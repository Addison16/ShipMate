import { SecretVault } from "@shipmate/providers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, testApp } from "../testing.js";
import { DiscordAlerts, DiscordSettings, type StoredHook } from "./discord-alerts.js";
import type { Reading } from "./monitor.js";
import type { Report } from "./policy.js";

const token = "sample-secret-for-tests".repeat(3);
const url = `https://discord.com/api/webhooks/123456789012345678/${token}`;
const vault = new SecretVault("test master key only");
const report: Report = {
  platform: "unraid",
  version: "7.2.3",
  policy: "a".repeat(64),
  targets: [],
  changes: false,
  diagnostics: false,
  images: [],
  diskUsedPercent: 96,
};
const read = (severity?: "critical" | "warning"): Reading => ({
  report,
  at: Date.now(),
  findings: severity
    ? [{ code: "disk", target: "server", severity, title: token, evidence: token, advice: token }]
    : [],
});
const create = (mode: StoredHook["mode"]) =>
  new DiscordAlerts("tower", { mode, ciphertext: vault.encrypt(url) }, vault, vi.fn());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Discord server alerts", () => {
  it("accepts only the exact Discord HTTPS endpoint and rejects redirects and token leaks", async () => {
    for (const address of [
      url.replace("https:", "http:"),
      url.replace("discord.com", "discord.com.evil.example"),
      url.replace("discord.com", "discord.com@localhost"),
      url.replace("discord.com", "discord.com:443"),
      `${url}/messages`,
      `${url}?wait=false`,
      `${url}#test`,
      `${url}%2Fmore`,
      url.replace("/api/", "/foo/../api/"),
    ])
      expect(DiscordSettings.safeParse({ mode: "all", url: address }).success).toBe(false);
    const send = vi.fn().mockRejectedValue(new Error(url));
    vi.stubGlobal("fetch", send);
    const channel = create("critical");
    await expect(channel.test()).rejects.toMatchObject({
      statusCode: 502,
      message: expect.not.stringContaining(token),
    });
    expect(send).toHaveBeenCalledWith(
      `${url}?wait=true`,
      expect.objectContaining({ redirect: "error", method: "POST" }),
    );
    await expect(channel.test()).rejects.toMatchObject({ statusCode: 429 });
    channel.close();
  });
  it("batches transitions, holds missing data and throttles repeated incidents", async () => {
    vi.useFakeTimers();
    const send = vi.fn().mockImplementation(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", send);
    const channel = create("critical");
    channel.sample(read("warning"));
    expect(send).not.toHaveBeenCalled();
    channel.sample(read("critical"));
    channel.sample(read("critical"));
    channel.sample();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1].body).not.toContain(token);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send.mock.calls[1]?.[1].body).toContain("Connector offline");
    expect(send.mock.calls[1]?.[1].body).not.toContain("Cleared");
    channel.sample(read());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send.mock.calls[2]?.[1].body).toContain("Connector online");
    expect(send.mock.calls[2]?.[1].body).toContain("Cleared");
    channel.sample(read("critical"));
    channel.close();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send).toHaveBeenCalledTimes(3);
    const silent = create("only");
    silent.sample();
    silent.sample(read());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send).toHaveBeenCalledTimes(4);
    silent.close();
  });
  it("respects Discord Retry-After and keeps sensitive responses private", async () => {
    vi.useFakeTimers();
    const send = vi
      .fn()
      .mockImplementation(
        async () => new Response(url, { status: 429, headers: { "Retry-After": "60" } }),
      );
    vi.stubGlobal("fetch", send);
    const channel = create("all");
    channel.sample(read("warning"));
    await vi.advanceTimersByTimeAsync(1);
    channel.sample(read("critical"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send).toHaveBeenCalledTimes(2);
    channel.close();
  });
});

it.skipIf(!TEST_DATABASE_URL)(
  "only the owner can opt into a private encrypted webhook, test it or remove it without granting an agent",
  async () => {
    const { app } = await testApp(TEST_DATABASE_URL as string);
    try {
      const send = vi.fn().mockImplementation(async () => new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", send);
      const password = "correct horse";
      const setup = await app.inject({
        method: "POST",
        url: "/api/setup",
        payload: { email: "owner@example.com", displayName: "Owner", password },
      });
      const cookie = String(setup.headers["set-cookie"]).split(";")[0] ?? "";
      const api = (
        method: "POST" | "PUT" | "DELETE" | "GET",
        path: string,
        payload?: object,
        session = cookie,
      ) =>
        app.inject({
          method,
          url: path,
          headers: { cookie: session },
          ...(payload ? { payload } : {}),
        });
      const login = { email: "admin@example.com", password };
      await api("POST", "/api/users", { ...login, displayName: "Admin", role: "admin" });
      const admin =
        String((await api("POST", "/api/auth/login", login, "")).headers["set-cookie"]).split(
          ";",
        )[0] ?? "";
      const pair = (await api("POST", "/api/hosts", { name: "tower", platform: "unraid" })).json();
      const path = `/api/servers/${pair.id}/discord`;
      const poll = () =>
        app.inject({
          method: "POST",
          url: "/api/host-connector/poll",
          headers: { authorization: `Bearer ${pair.token}` },
          payload: {
            report: {
              ...report,
              targets: [{ name: "private_workload", state: "failed", identity: "e".repeat(64) }],
            },
          },
        });
      await poll();
      expect(send).not.toHaveBeenCalled();
      expect((await api("PUT", path, { mode: "critical", url }, admin)).statusCode).toBe(403);
      expect((await api("PUT", path, { mode: "critical" })).statusCode).toBe(400);
      const saved = await api("PUT", path, { mode: "critical", url });
      expect(saved.json()).toEqual({ ok: true });
      expect((await api("PUT", path, { mode: "all" })).statusCode).toBe(200);
      expect((await api("POST", `${path}/test`, {}, admin)).statusCode).toBe(403);
      expect((await api("POST", `${path}/test`, {})).statusCode).toBe(200);
      await poll();
      await poll();
      const payload = JSON.parse(send.mock.calls[1]?.[1].body);
      expect(payload.allowed_mentions.parse).toEqual([]);
      expect(payload.embeds[0].description).toContain("Workload failure");
      expect(JSON.stringify(payload)).not.toContain("private_workload");
      const hosts = await api("GET", "/api/servers");
      expect(hosts.json().hosts[0].discord).toEqual({ mode: "all" });
      expect(hosts.json().hosts[0].agents).toEqual([]);
      const state = await app.services.settings.getJson("managedHosts");
      const events = await app.services.audit.list({ limit: 20 });
      expect(JSON.stringify([saved.body, hosts.body, state, events])).not.toContain(token);
      expect(hosts.body).not.toContain("ciphertext");
      expect((await api("DELETE", path, undefined, admin)).statusCode).toBe(403);
      expect((await api("DELETE", path)).statusCode).toBe(200);
      expect(JSON.stringify(await app.services.settings.getJson("managedHosts"))).not.toContain(
        "ciphertext",
      );
      expect((await api("POST", `${path}/test`, {})).statusCode).toBe(409);
      await poll();
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  },
);

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, testApp } from "../testing.js";
import type { Report } from "./policy.js";

const media = { name: "media", state: "running", identity: "b".repeat(64) };
const report: Report = {
  platform: "unraid",
  version: "7.2.3",
  targets: [media],
  policy: "a".repeat(64),
  changes: true,
  images: [],
  diagnostics: false,
};

describe.skipIf(!TEST_DATABASE_URL)("owner dashboard container controls", () => {
  let app: Awaited<ReturnType<typeof testApp>>["app"];
  let owner = "",
    other = "",
    admin = "",
    id = "",
    token = "";
  const login = { email: "owner@example.com", password: "correct horse" };
  const api = async (url: string, payload: object, cookie = owner) =>
    app.inject({ method: "POST", url, headers: { cookie }, payload });
  const session = async (email: string) =>
    String((await api("/api/auth/login", { ...login, email }, "")).headers["set-cookie"]).split(
      ";",
    )[0] ?? "";
  const preview = (action = "restart", cookie = owner, target = "media") =>
    api(`/api/servers/${id}/preview`, { target, action }, cookie);
  const confirm = (planId: string, cookie = owner, host = id) =>
    api(`/api/servers/${host}/confirm`, { planId }, cookie);
  const poll = async (update: Partial<Report> = {}, result?: object) =>
    (
      await app.inject({
        method: "POST",
        url: "/api/host-connector/poll",
        headers: { authorization: `Bearer ${token}` },
        payload: { report: { ...report, ...update }, result },
      })
    ).json();

  beforeAll(async () => {
    ({ app } = await testApp(TEST_DATABASE_URL as string, {
      web: {
        lookup: async () => ["93.184.216.34"],
        fetch: async () =>
          new Response(
            "<article>Version 7.2.3 docker start media docker stop media docker restart media Docker management: List and manage Docker containers</article>",
            { headers: { "content-type": "text/html" } },
          ),
      },
    }));
    const first = await api("/api/setup", { ...login, displayName: "Owner" });
    owner = String(first.headers["set-cookie"]).split(";")[0] ?? "";
    other = await session(login.email);
    const email = "admin@example.com";
    await api("/api/users", { ...login, email, displayName: "Admin", role: "admin" });
    admin = await session(email);
    ({ id, token } = (await api("/api/hosts", { name: "tower", platform: "unraid" })).json());
  });
  afterAll(async () => {
    await app?.close();
  });

  it("requires an owner, a supported operation and an online, writable, unprotected target with official guidance", async () => {
    expect((await preview("restart", admin)).statusCode).toBe(403);
    expect((await preview("launch")).statusCode).toBe(400);
    expect((await preview()).statusCode).toBe(409);
    await poll();
    expect((await preview("restart", owner, "shipmate")).statusCode).toBe(403);
    for (const overrides of [
      { changes: false },
      { native: true, nativeRestart: false },
      { version: "7.2.4" },
      { targets: [] },
      { targets: [{ ...media, state: "paused" }] },
    ]) {
      await poll(overrides);
      expect((await preview()).statusCode).toBe(409);
    }
    await poll();
    expect((await preview("start")).statusCode).toBe(409);
    expect((await poll()).job).toBeNull();
  });

  it("binds a review to one session, host, identity, state, policy and expiry", async () => {
    for (const changed of [
      { policy: "d".repeat(64) },
      { targets: [{ ...media, state: "exited" }] },
      { targets: [{ ...media, identity: "c".repeat(64) }] },
      { changes: false },
    ]) {
      await poll();
      const { planId } = (await preview()).json();
      expect((await poll(changed)).job).toBeNull();
      expect((await confirm(planId)).statusCode).toBe(409);
      await poll();
      expect((await confirm(planId)).statusCode).toBe(409);
    }
    const { planId } = (await preview()).json();
    const time = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 121_000);
    try {
      await poll();
      expect((await confirm(planId)).statusCode).toBe(409);
    } finally {
      time.mockRestore();
    }
  });

  it("requires confirmation, dispatches each action once and records outcomes without granting any agents", async () => {
    for (const action of ["stop", "start", "restart"]) {
      const update = { targets: [{ ...media, state: action === "start" ? "exited" : "running" }] };
      await poll(update);
      const r = await preview(action);
      expect(r.statusCode).toBe(200);
      expect(r.headers["cache-control"]).toBe("no-store");
      const { planId, evidence } = r.json();
      expect(evidence[0].url).toContain("/release-notes/7.2.3/");
      expect((await confirm(planId, admin)).statusCode).toBe(403);
      expect((await confirm(planId, other)).statusCode).toBe(409);
      expect((await confirm(planId, owner, "other-host")).statusCode).toBe(409);
      expect((await poll(update)).job).toBeNull();
      const result = confirm(planId);
      await vi.waitFor(
        async () => {
          expect((await poll(update)).job).toMatchObject({
            id: planId,
            identity: media.identity,
            change: { host: "tower", target: media.name, action },
          });
        },
        { timeout: 3000 },
      );
      expect((await confirm(planId)).statusCode).toBe(409);
      expect((await poll(update)).job).toBeNull();
      await poll(update, { id: planId, ok: true });
      expect((await result).json()).toEqual({ outcome: "completed" });
    }
    const [host] = await app.services.hosts.dashboard();
    expect(host?.agents).toEqual([]);
    expect(host?.history[0]?.summary).toContain("restart media on tower · completed");
    const repairs = await app.services.hosts.journal.page(id, { filter: "repairs" });
    expect(repairs.entries).toHaveLength(3);
    for (const row of repairs.entries)
      expect(row).toMatchObject({
        target: "media",
        outcome: "completed",
        endedAt: expect.any(String),
      });
    const audit = await app.services.audit.list({ limit: 20 });
    expect(audit.filter((item) => item.action === "server.change")).toHaveLength(6);
  });

  it("cancels a confirmed action when the owner signs out before pickup", async () => {
    await poll();
    const { planId } = (await preview("stop", other)).json();
    const result = confirm(planId, other);
    await vi.waitFor(async () => {
      const [entry] = await app.services.audit.list({ limit: 1 });
      expect(entry?.summary).toContain("stop media on tower · approved");
    });
    await api("/api/auth/logout", {}, other);
    expect((await poll()).job).toBeNull();
    expect((await result).json()).toEqual({ outcome: "cancelled" });
  });
});

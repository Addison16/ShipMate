import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SetupTicket } from "@shipmate/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, testApp } from "../testing.js";
import { HOST_INSTALLER, HOST_SETUP } from "./setup.js";

const available =
  process.platform === "linux" &&
  ["bash", "jq", "curl", "flock", "nohup"].every((bin) => spawnSync("which", [bin]).status === 0);

describe.skipIf(!TEST_DATABASE_URL)("guided host setup", () => {
  let app: Awaited<ReturnType<typeof testApp>>["app"];
  let cookie = "",
    url = "",
    admin = "";
  const path = "/api/hosts/setup";
  const plan = { platform: "docker", name: "demo", targets: ["media"], changes: false };
  const create = (opts: object = {}, session = cookie) =>
    app.inject({
      method: "POST",
      url: path,
      headers: { cookie: session },
      payload: { ...plan, url, ...opts },
    });
  const status = (id: string) =>
    app.inject({ method: "GET", url: `${path}/${id}`, headers: { cookie } });
  const redeem = ({ id, code }: SetupTicket, method: "GET" | "POST" = "POST") =>
    app.inject({ method, url: HOST_SETUP, headers: { authorization: `Bearer ${id}.${code}` } });
  beforeAll(async () => {
    ({ app } = await testApp(TEST_DATABASE_URL as string));
    url = await app.listen({ host: "127.0.0.1", port: 0 });
    const owner = await app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { email: "owner@example.com", displayName: "Owner", password: "correct horse" },
    });
    cookie = String(owner.headers["set-cookie"]).split(";")[0] ?? "";
    const payload = { email: "admin@example.com", password: "correct horse" };
    await app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie },
      payload: { ...payload, displayName: "Admin", role: "admin" },
    });
    const second = await app.inject({ method: "POST", url: "/api/auth/login", payload });
    admin = String(second.headers["set-cookie"]).split(";")[0] ?? "";
  });
  afterAll(async () => {
    await app?.close();
  });
  it("only lets owners create validated plans, even on a LAN", async () => {
    expect((await create({}, "")).statusCode).toBe(401);
    expect((await create({}, admin)).statusCode).toBe(403);
    for (const bad of [
      { url: "http://192.168.1.2:3000" },
      { url: "https://ok';echo no" },
      { url: "https://server:65536" },
      { url: "https://u:p@server" },
      { apiUrl: "https://tower/graphql" },
      { name: "../" },
      { targets: ["*"] },
      { targets: ["a", "a"] },
      { targets: [], changes: true },
      { platform: "proxmox", targets: ["media"] },
      { token: "private" },
    ]) {
      expect((await create(bad)).statusCode).toBe(400);
    }
  });
  it("pins the secret-free release bundle and allows cancellation, expiry and one redemption", async () => {
    const r = await create({
      name: "tower",
      platform: "unraid",
      apiUrl: "https://tower.example.com/graphql",
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    const ticket = r.json<SetupTicket>();
    const download = await app.inject({ method: "GET", url: HOST_INSTALLER });
    expect(download.statusCode).toBe(200);
    expect(download.body).toContain("native_snapshot()");
    expect(download.body).not.toContain(ticket.code);
    expect(ticket.command).toContain(createHash("sha256").update(download.body).digest("hex"));
    expect(ticket.command).not.toContain(ticket.code);
    expect((await redeem({ ...ticket, code: "b".repeat(32) })).statusCode).toBe(401);
    expect((await redeem(ticket, "GET")).json()).toMatchObject({
      targets: ["media"],
      apiUrl: "https://tower.example.com/graphql",
    });
    expect((await status(ticket.id)).json()).toEqual({ pending: true, host: null });
    const cancel = (id: string) =>
      app.inject({ method: "DELETE", url: `${path}/${id}`, headers: { cookie } });
    await cancel(ticket.id);
    expect((await redeem(ticket)).statusCode).toBe(401);
    const expired = (await create()).json<SetupTicket>();
    const time = vi.spyOn(Date, "now").mockReturnValue(Date.now() + expired.lifetime + 1);
    try {
      expect((await redeem(expired)).statusCode).toBe(401);
    } finally {
      time.mockRestore();
    }
    const fresh = (await create()).json<SetupTicket>();
    const results = await Promise.all([redeem(fresh), redeem(fresh)]);
    expect(results.map((x) => x.statusCode).sort()).toEqual([200, 401]);
    const token = results.find((x) => x.statusCode === 200)?.json().token;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    await cancel(fresh.id);
    const state = await status(fresh.id);
    expect(state.json()).toMatchObject({ pending: false, host: { online: false, access: "off" } });
    expect(state.body).not.toContain(token);
    expect((await create()).statusCode).toBe(409);
  });
  it.skipIf(!available)(
    "asks for private Unraid storage and explicit permission before activation",
    async () => {
      const home = mkdtempSync(join(tmpdir(), "shipmate-unraid-"));
      const ticket = (
        await create({ name: "tower", platform: "unraid", changes: true })
      ).json<SetupTicket>();
      const bundle = await app.inject({ method: "GET", url: HOST_INSTALLER });
      const script = join(home, "setup.sh");
      const version = join(home, "version");
      const share = join(home, "shipmate-admin");
      const dir = join(share, `.shipmate-tower-${ticket.id.slice(0, 8)}`);
      // Substitute private paths only in this fixture. Never touch an actual NAS or daemon.
      writeFileSync(
        script,
        bundle.body
          .replaceAll("/etc/unraid-version", version)
          .replaceAll("/mnt/user", home)
          .replaceAll("/var/local/emhttp/var.ini", join(home, "no-array")),
      );
      writeFileSync(version, 'version="7.2.3"\n');
      writeFileSync(
        join(home, "docker"),
        `#!/bin/bash
if [[ $2 == inspect ]]; then echo '/media ${"a".repeat(64)} running none 0 0 false demo:1 {}'; fi
`,
        { mode: 0o700 },
      );
      const run = (answer: string) =>
        new Promise<string>((resolve, reject) => {
          const child = spawn("bash", [script, url, ticket.id], {
            env: { ...process.env, PATH: `${home}:${process.env.PATH}` },
          });
          let output = "";
          child.stdout.on("data", (d) => {
            output += d;
          });
          child.stderr.on("data", (d) => {
            output += d;
          });
          child.on("error", reject);
          child.on("close", () => resolve(output));
          child.stdin.end(`${ticket.code}\nyes\n${answer}\n`);
        });
      let pid = 0;
      try {
        expect(await run("no")).toContain("Create a private shipmate-admin share");
        expect(existsSync(share)).toBe(false);
        mkdirSync(share, { mode: 0o700 });
        expect(await run("no")).toContain("choose read-only");
        expect(existsSync(dir)).toBe(false);
        expect((await status(ticket.id)).json()).toEqual({ pending: true, host: null });
        const output = await run("allow");
        pid = Number(/PID (\d+)/.exec(output)?.[1]);
        expect(pid, output).toBeGreaterThan(1);
        expect(output).toContain("Detected unraid 7.2.3");
        expect(output).toContain(join(dir, "start.sh"));
        expect(output).not.toContain(ticket.code);
        await vi.waitFor(
          async () =>
            expect((await status(ticket.id)).json().host).toMatchObject({
              online: true,
              version: "7.2.3",
              platform: "unraid",
              targets: ["media"],
              changes: true,
              access: "off",
            }),
          { timeout: 5000 },
        );
      } finally {
        if (pid > 1) process.kill(pid);
        rmSync(home, { recursive: true, force: true });
      }
    },
  );
  it.skipIf(!available)(
    "runs the exact generated command, fails closed on missing targets, then connects read-only",
    async () => {
      const home = mkdtempSync(join(tmpdir(), "shipmate-install-"));
      const ticket = (await create({ name: "engine" })).json<SetupTicket>();
      const dir = join(home, `.shipmate-engine-${ticket.id.slice(0, 8)}`);
      const docker = join(home, "docker");
      const run = () =>
        new Promise<{ code: number | null; output: string }>((resolve, reject) => {
          const child = spawn("bash", ["-c", ticket.command], {
            env: { ...process.env, HOME: home, PATH: `${home}:${process.env.PATH}` },
          });
          let output = "";
          child.stdout.on("data", (d) => {
            output += d;
          });
          child.stderr.on("data", (d) => {
            output += d;
          });
          child.on("error", reject);
          child.on("close", (code) => resolve({ code, output }));
          child.stdin.end(`${ticket.code}\n`);
        });
      const stub = `#!/bin/bash
if [[ $1 == version ]]; then echo 28.0.1; fi
`;
      let pid = 0;
      try {
        writeFileSync(docker, stub, { mode: 0o700 });
        const failed = await run();
        expect(failed.output).toContain("Could not find media");
        expect(failed.code).not.toBe(0);
        expect(existsSync(dir)).toBe(false);
        expect((await status(ticket.id)).json()).toEqual({ pending: true, host: null });
        writeFileSync(
          docker,
          stub +
            `if [[ $2 == inspect ]]; then echo '/media ${"a".repeat(64)} running none 0 0 false demo:1 {}'; fi\n`,
        );
        const installed = await run();
        pid = Number(/PID (\d+)/.exec(installed.output)?.[1]);
        expect(installed.code, installed.output).toBe(0);
        expect(pid).toBeGreaterThan(1);
        const file = join(dir, "connector.json");
        const config = JSON.parse(readFileSync(file, "utf8"));
        expect(config).toMatchObject({
          platform: "docker",
          url,
          targets: ["media"],
          changes: false,
          images: [],
          diagnostics: false,
        });
        expect(statSync(file).mode & 0o777).toBe(0o600);
        expect(statSync(dir).mode & 0o777).toBe(0o700);
        expect(installed.output).not.toContain(config.token);
        expect(installed.output).not.toContain(ticket.code);
        await vi.waitFor(
          async () =>
            expect((await status(ticket.id)).json().host).toMatchObject({
              online: true,
              version: "28.0.1",
              targets: ["media"],
              access: "off",
              changes: false,
            }),
          { timeout: 5000 },
        );
        expect((await redeem(ticket)).statusCode).toBe(401);
      } finally {
        if (pid > 1) process.kill(pid);
        rmSync(home, { recursive: true, force: true });
      }
    },
  );
});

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
  it("keeps blank host status read-only and waits for the owner to confirm discovery", async () => {
    const request = (t: SetupTicket, containers: string[], labels?: Record<string, string>) =>
      app.inject({
        method: "POST",
        url: HOST_SETUP,
        headers: { authorization: `Bearer ${t.id}.${t.code}` },
        payload: { containers, labels },
      });
    const choose = (t: SetupTicket, targets: string[], session = cookie) =>
      app.inject({
        method: "PUT",
        url: `${path}/${t.id}/targets`,
        headers: { cookie: session },
        payload: { targets },
      });
    for (const platform of ["unraid", "docker", "truenas", "proxmox"]) {
      const hostOnly = (
        await create({ platform, targets: [], name: platform })
      ).json<SetupTicket>();
      expect(hostOnly.command).toContain(HOST_INSTALLER);
      expect((await request(hostOnly, ["hidden"])).statusCode).toBe(409);
      expect((await redeem(hostOnly, "GET")).json()).toMatchObject({ targets: [], changes: false });
    }
    expect((await create({ targets: ["web"], discover: true })).statusCode).toBe(400);
    for (const platform of ["proxmox", "truenas"]) {
      const prox = platform === "proxmox";
      const id = prox ? "vm:101" : "media";
      const labels = prox ? { [id]: "fileserver" } : undefined;
      const setup = (
        await create({ name: `test-${platform}`, platform, targets: [], discover: true })
      ).json<SetupTicket>();
      expect((await request(setup, [prox ? "media" : "vm:101"])).statusCode).toBe(400);
      expect((await request(setup, [id], { "ct:104": "other" })).statusCode).toBe(400);
      expect((await request(setup, [id], { [id]: "bad label!" })).statusCode).toBe(400);
      expect((await request(setup, [id], labels)).statusCode).toBe(200);
      const progress = (await status(setup.id)).json();
      expect(progress.containers).toEqual([id]);
      expect(progress.labels).toEqual(labels);
      expect((await choose(setup, [prox ? "vm:102" : "other"])).statusCode).toBe(400);
      expect((await choose(setup, [id])).statusCode).toBe(200);
      expect((await status(setup.id)).json()).toEqual({
        pending: true,
        host: null,
        selected: [id],
      });
      expect((await redeem(setup, "GET")).json()).toMatchObject({
        targets: [id],
        discover: false,
        changes: false,
      });
    }
    const t = (await create({ targets: [], discover: true, changes: true })).json<SetupTicket>();
    expect((await redeem(t)).statusCode).toBe(409);
    expect((await choose(t, ["web"])).statusCode).toBe(409);
    expect((await request({ ...t, code: "c".repeat(32) }, ["web"])).statusCode).toBe(401);
    expect((await request(t, ["--all"])).statusCode).toBe(400);
    expect((await request(t, ["web", "Media", "web"])).statusCode).toBe(200);
    expect((await request(t, ["other"])).statusCode).toBe(409);
    expect((await status(t.id)).json()).toMatchObject({ containers: ["Media", "web"], host: null });
    expect((await redeem(t)).statusCode).toBe(409);
    expect((await choose(t, ["web"], admin)).statusCode).toBe(403);
    const other = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "owner@example.com", password: "correct horse" },
    });
    const session = String(other.headers["set-cookie"]).split(";")[0] ?? "";
    expect((await choose(t, ["web"], session)).statusCode).toBe(403);
    expect(
      (
        await app.inject({ method: "GET", url: `${path}/${t.id}`, headers: { cookie: session } })
      ).json(),
    ).toEqual({ pending: true, host: null });
    for (const names of [[], ["other"], ["media"], ["web", "web"]])
      expect((await choose(t, names)).statusCode).toBe(400);
    expect((await choose(t, ["Media"])).statusCode).toBe(200);
    expect((await status(t.id)).json()).toEqual({ pending: true, host: null, selected: ["Media"] });
    expect((await choose(t, ["web"])).statusCode).toBe(409);
    expect((await redeem(t, "GET")).json()).toMatchObject({
      discover: false,
      targets: ["Media"],
      changes: true,
    });
    expect((await redeem(t)).statusCode).toBe(200);
    expect((await status(t.id)).json()).toMatchObject({ host: { access: "off" } });
    await app.inject({ method: "DELETE", url: `/api/hosts/${t.id}`, headers: { cookie } });
    expect((await create({ targets: [], logViewer: true })).statusCode).toBe(400);
    expect(
      (
        await create({
          platform: "unraid",
          apiUrl: "https://tower.example.com/graphql",
          logViewer: true,
        })
      ).statusCode,
    ).toBe(400);
    const empty = (
      await create({ targets: [], discover: true, logViewer: true })
    ).json<SetupTicket>();
    expect((await request(empty, [])).statusCode).toBe(200);
    expect((await choose(empty, [])).statusCode).toBe(200);
    expect((await redeem(empty, "GET")).json()).not.toHaveProperty("logViewer");
    expect((await redeem(empty, "GET")).json()).toMatchObject({
      discover: false,
      targets: [],
      changes: false,
    });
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
    const runner = await app.inject({ method: "GET", url: `${HOST_INSTALLER}?file=host` });
    expect(runner.statusCode).toBe(200);
    expect(runner.body).toContain("read_logs()");
    expect(download.body).toContain(runner.body.trimEnd());
    expect(runner.body).not.toContain(ticket.code);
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
    "discovers running and stopped Docker names and stores only the chosen workload",
    async () => {
      const home = mkdtempSync(join(tmpdir(), "shipmate-selection-"));
      const ticket = (
        await create({ name: "containers", targets: [], discover: true })
      ).json<SetupTicket>();
      const dir = join(home, `.shipmate-containers-${ticket.id.slice(0, 8)}`);
      let pid = 0;
      let output = "";
      writeFileSync(
        join(home, "docker"),
        `#!/bin/bash
if [[ $1 == version ]]; then echo 28.0.1; fi
if [[ $2 == ls && $3 == -a && $5 == '{{.Names}}' ]]; then printf 'media\\nstopped\\n'; fi
if [[ $2 == inspect && $5 == stopped ]]; then echo '/stopped ${"e".repeat(64)} exited none 0 0 false demo:1 {}'; fi
`,
        { mode: 0o700 },
      );
      const child = spawn("bash", ["-c", ticket.command], {
        env: { ...process.env, HOME: home, PATH: `${home}:${process.env.PATH}` },
      });
      child.stdout.on("data", (d) => {
        output += d;
      });
      child.stderr.on("data", (d) => {
        output += d;
      });
      const done = new Promise((resolve) => child.on("close", resolve));
      child.stdin.end(`${ticket.code}\n`);
      try {
        await vi.waitFor(
          async () =>
            expect((await status(ticket.id)).json().containers, output).toEqual([
              "media",
              "stopped",
            ]),
          { timeout: 6000 },
        );
        const result = await app.inject({
          method: "PUT",
          url: `${path}/${ticket.id}/targets`,
          headers: { cookie },
          payload: { targets: ["stopped"] },
        });
        expect(result.statusCode).toBe(200);
        const exit = await done;
        pid = Number(/PID (\d+)/.exec(output)?.[1]);
        expect(exit, output).toBe(0);
        expect(pid).toBeGreaterThan(1);
        expect(output).not.toContain(ticket.code);
        expect(output).not.toContain("media");
        expect(JSON.parse(readFileSync(join(dir, "connector.json"), "utf8"))).toMatchObject({
          targets: ["stopped"],
          changes: false,
        });
        await vi.waitFor(
          async () =>
            expect((await status(ticket.id)).json().host).toMatchObject({
              online: true,
              targets: ["stopped"],
              access: "off",
            }),
          { timeout: 5000 },
        );
      } finally {
        if (pid > 1) process.kill(pid);
        await app.inject({ method: "DELETE", url: `${path}/${ticket.id}`, headers: { cookie } });
        rmSync(home, { recursive: true, force: true });
      }
    },
  );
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

import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { ServerEvent } from "@shipmate/core";
import ssh2 from "ssh2";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SettingsService } from "../services/settings.js";
import { WebService } from "../services/web.js";
import { TEST_DATABASE_URL, testApp } from "../testing.js";
import { proxyFixture } from "./nginx-proxy.fixture.js";
import { Change, officialGuidance, type Report, validateChange } from "./policy.js";

const workload = { name: "media", state: "running", identity: "b".repeat(64) };
const report: Report = {
  platform: "unraid",
  version: "7.2.3",
  targets: [workload],
  policy: "a".repeat(64),
  changes: true,
  images: ["nginx:1.27"],
  diagnostics: false,
  load: 0.3,
  uptimeSeconds: 1234,
  availableMiB: 5000,
  totalMiB: 8000,
  diskUsedPercent: 55,
};
const change = { host: "tower", target: "media", action: "restart" } as const;
const reason = "Restart the unhealthy container using the documented restart operation.";
const page = (text: string) => new Response(text, { headers: { "content-type": "text/html" } });
const lookup = async () => ["93.184.216.34"];
const fakeWeb = (text: string) =>
  new WebService({ getJson: async () => null } as unknown as SettingsService, {
    lookup,
    fetch: async () => page(text),
  });

describe("server action policy", () => {
  it("checks the server's local policy and rejects unsafe or incomplete launches", () => {
    const launch = {
      host: "tower",
      action: "launch",
      image: "nginx:1.27",
      target: "sm-demo",
    } as const;
    expect(validateChange(report, launch).identity).toBe("new");
    for (const invalid of [
      { image: "nginx:latest" },
      { target: "--network=host" },
      { mount: "/mnt/user" },
      { hostPort: 80 },
      { command: "bash" },
    ]) {
      expect(Change.safeParse({ ...launch, ...invalid }).success).toBe(false);
    }
    for (const invalid of [{ target: "media" }, { image: "other:1" }, { containerPort: 80 }]) {
      expect(() => validateChange(report, { ...launch, ...invalid })).toThrow();
    }
    expect(() => validateChange({ ...report, changes: false }, change)).toThrow(/read-only/);
    expect(() =>
      validateChange(report, { ...change, target: "server", action: "diagnostics" }),
    ).toThrow();
    expect(() =>
      validateChange(
        { ...report, diagnostics: true },
        { ...change, target: "server", action: "diagnostics" },
      ),
    ).not.toThrow();
  });
  it("refuses wrong versions, wrong actions and redirects away from official pages", async () => {
    for (const text of [
      "Version 7.2.30 docker restart",
      "Version 7.2.3 docker start",
      "Version 7.2.3-rc.1 docker restart",
    ]) {
      await expect(officialGuidance(fakeWeb(text), report, change)).rejects.toThrow(/verify/);
    }
    const web = new WebService({ getJson: async () => null } as unknown as SettingsService, {
      lookup,
      fetch: async () => Response.redirect("https://example.com/", 302),
    });
    await expect(officialGuidance(web, report, change)).rejects.toThrow(/moved/);
  });
  it("ties each platform to its native operations and versioned references", async () => {
    const pve: Report = {
      ...report,
      platform: "proxmox",
      version: "9.0.3",
      targets: [{ ...workload, name: "ct:100", commands: ["shutdown"] }],
    };
    const shutdown = { ...change, action: "shutdown", target: "ct:100" } as const;
    expect(() => validateChange(pve, { ...shutdown, action: "start" })).toThrow();
    expect(validateChange(pve, shutdown).identity).toBe(workload.identity);
    expect(
      await officialGuidance(fakeWeb("Proxmox VE Admin Guide for 9.x"), pve, shutdown),
    ).toMatchObject([
      { url: expect.stringContaining("9-x") },
      { excerpt: expect.stringContaining("pct help shutdown") },
    ]);
    const nas: Report = { ...report, platform: "truenas", version: "25.10.1" };
    expect(() => validateChange(nas, change)).toThrow();
    expect(
      await officialGuidance(fakeWeb("app.redeploy This method is a job."), nas, {
        ...change,
        action: "redeploy",
      }),
    ).toMatchObject([{ url: "https://api.truenas.com/v25.10/api_methods_app.redeploy.html" }]);
    expect(
      await officialGuidance(
        fakeWeb("28.3.1 Docker container restart [OPTIONS]"),
        { ...report, platform: "docker", version: "28.3.1" },
        change,
      ),
    ).toHaveLength(2);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("managed servers in a real chat", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let cookie = "",
    admin = "",
    id = "",
    token = "",
    userId = "",
    crewId = "";
  const api = (
    method: "POST" | "PUT" | "DELETE" | "GET",
    url: string,
    body?: object,
    as = cookie,
  ) => t.app.inject({ method, url, headers: { cookie: as }, ...(body ? { payload: body } : {}) });
  const poll = (r = report, result?: object, credential = token) =>
    t.app.inject({
      method: "POST",
      url: "/api/host-connector/poll",
      headers: { authorization: `Bearer ${credential}` },
      payload: { report: r, result },
    });
  const path = "/api/crew/captain/hosts";
  const grant = (access: string) => api("PUT", `${path}/${id}`, { access });
  const tools = () =>
    t.app.services.hosts.forTurn({
      userId,
      crew: { id: crewId, slug: "captain", name: "Captain" },
      active: async () => true,
      conversationId: "test-chat",
    });
  beforeAll(async () => {
    t = await testApp(TEST_DATABASE_URL as string, {
      web: {
        lookup,
        fetch: async (url) =>
          page(
            String(url).includes("release-notes")
              ? "Version 7.2.3 2025-12-18"
              : "To restart, use docker restart container-name. Use appdata and bind mounts.",
          ),
      },
    });
    const first = await api("POST", "/api/setup", {
      email: "owner@example.com",
      displayName: "Owner",
      password: "correct horse",
    });
    cookie = String(first.headers["set-cookie"]).split(";")[0] ?? "";
    userId = first.json().user.id;
    crewId = (await t.app.services.crew.row("captain")).id;
    await api("PUT", "/api/settings", { defaultModel: "faux/m" });
    await api("POST", "/api/users", {
      email: "admin@example.com",
      displayName: "Admin",
      password: "correct horse",
      role: "admin",
    });
    admin =
      String(
        (
          await api(
            "POST",
            "/api/auth/login",
            { email: "admin@example.com", password: "correct horse" },
            "",
          )
        ).headers["set-cookie"],
      ).split(";")[0] ?? "";
    ({ id, token } = (
      await api("POST", "/api/hosts", { name: "tower", platform: "unraid" })
    ).json());
  });
  afterAll(async () => {
    await t?.app.close();
  });

  it("starts off even for the Captain, keeps credentials out of settings and blocks non-owners", async () => {
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(tools()).toBeUndefined();
    expect((await api("GET", path)).body).not.toContain(token);
    expect(JSON.stringify(await t.app.services.settings.getJson("managedHosts"))).not.toContain(
      token,
    );
    expect((await api("GET", path, undefined, admin)).statusCode).toBe(403);
    expect((await api("PUT", `${path}/${id}`, { access: "manage" }, admin)).statusCode).toBe(403);
    expect((await poll(report, undefined, "invalid")).statusCode).toBe(401);
    expect((await poll({ ...report, platform: "docker" })).statusCode).toBe(409);
    expect((await poll()).statusCode).toBe(200);
    await grant("inspect");
    expect(tools()?.manage).toBe(false);
    expect(await tools()?.status()).toMatchObject([
      { version: "7.2.3", access: "inspect", online: true },
    ]);
    await expect(tools()?.plan(change)).rejects.toThrow(/permission/);
    expect((await api("GET", "/api/crew/shipwright/hosts")).json().hosts[0].access).toBe("off");
    await grant("off");
  });

  it("gives full-access agents no implicit rights, checks sources before approval, delivers once and revokes in a cached session", async () => {
    await poll();
    let chat = (await api("POST", "/api/conversations", {})).json().conversation;
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString())));
    const start = () => {
      events.length = 0;
      ws.send(
        JSON.stringify({
          type: "send",
          conversationId: chat.id,
          text: "Check the media container on tower",
        }),
      );
    };
    const done = () =>
      vi.waitFor(() => expect(events.some((e) => e.type === "status" && !e.busy)).toBe(true), {
        timeout: 7000,
      });
    const visible = async () => {
      let names: string[] = [];
      t.faux.setResponses([
        (ctx) => {
          const live = new Set<string>();
          for (const message of ctx.messages)
            if (message.role === "system") {
              for (const tool of message.toolsRemoved ?? []) live.delete(tool.name);
              for (const tool of message.toolsAdded ?? []) live.add(tool.name);
            }
          names = [...live].filter((n) => n.startsWith("server_"));
          return fauxAssistantMessage("Done.");
        },
      ]);
      start();
      await done();
      return names;
    };
    try {
      await grant("off");
      expect(await visible()).toEqual([]);
      await grant("inspect");
      expect(await visible()).toEqual(["server_status", "server_research"]);
      await grant("manage");
      t.faux.setResponses([
        fauxAssistantMessage([fauxToolCall("server_status", {})]),
        fauxAssistantMessage([fauxToolCall("server_plan", change)]),
        (ctx) => {
          const latest = ctx.messages.at(-1);
          const data = latest?.role === "toolResult" ? latest.content[0] : null;
          if (data?.type !== "text") throw new Error("Plan missing");
          return fauxAssistantMessage([
            fauxToolCall("server_apply", { planId: JSON.parse(data.text).planId, reason }),
          ]);
        },
        fauxAssistantMessage("Done."),
      ]);
      start();
      const approvals = t.app.services.approvals;
      await vi.waitFor(() => expect(approvals.list(userId)).toHaveLength(1), { timeout: 6000 });
      const card = approvals.list(userId)[0];
      if (!card) throw new Error("Approval missing");
      expect(card).toMatchObject({
        everyTime: true,
        toolName: "server.change",
        serverChange: { reason },
      });
      expect(t.app.services.push.approvalPayload(userId, card)).not.toHaveProperty("approval");
      expect(card.detail).toContain("docs.unraid.net/unraid-os/release-notes/7.2.3/");
      expect((await poll()).json().job).toBeNull();
      approvals.decide(userId, card.id, "allow");
      const job = await vi.waitFor(async () => {
        const picked = (await poll()).json().job;
        expect(picked).toMatchObject({ change, identity: workload.identity });
        return picked;
      });
      expect((await poll()).json().job).toBeNull();
      await poll(report, { id: job.id, ok: true });
      await done();
      expect((await api("GET", "/api/audit")).body).toContain("→ media — completed");
      await grant("off");
      expect(await visible()).toEqual([]);
      const direct = { kind: "direct", crewSlug: "shipwright" };
      const agentPath = `/api/crew/shipwright/hosts/${id}`;
      chat = (await api("POST", "/api/conversations", direct)).json().conversation;
      await api("PUT", agentPath, { access: "inspect" });
      expect(await visible()).toEqual(["server_status", "server_research"]);
      chat = (await api("POST", "/api/conversations", { ...direct, private: true })).json()
        .conversation;
      expect(await visible()).toEqual([]);
      await api("PUT", agentPath, { access: "off" });
    } finally {
      ws.terminate();
    }
  });

  it("rejects old reports and expired plans even if the connector comes back", async () => {
    await grant("manage");
    await poll();
    const turn = tools();
    if (!turn) throw new Error("Missing tools");
    const { planId } = (await turn.plan(change)) as { planId: string };
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 301000);
    try {
      await expect(turn.plan(change)).rejects.toThrow(/offline/);
      await poll();
      await expect(turn.apply(planId, reason)).rejects.toThrow(/expired/);
      expect(t.app.services.approvals.list(userId)).toHaveLength(0);
    } finally {
      clock.mockRestore();
    }
  });

  it("pins the SSH host, separates discovery from grants and dispatches approved changes once", async () => {
    const url = `/api/servers/${id}/ssh`;
    await poll();
    expect((await api("POST", `${url}/key`, {}, admin)).statusCode).toBe(403);
    const made = await api("POST", `${url}/key`, {});
    expect(made.body).not.toMatch(/encrypted|PRIVATE KEY/);
    const pub = ssh2.utils.parseKey(made.json().hosts[0].ssh.publicKey);
    if (pub instanceof Error || Array.isArray(pub)) throw new Error("Invalid key");
    const hostKey = ssh2.utils.generateKeyPairSync("ed25519");
    const changes: unknown[] = [];
    const commands: unknown[] = [];
    let updated = false;
    let extra = false;
    const additions: string[][] = [];
    const setting = {
      target: "media",
      file: "prefs",
      field: "interval",
      value: 30,
      digest: "e".repeat(64),
    };
    const server = new ssh2.Server({ hostKeys: [hostKey.private] }, (client) => {
      client
        .on("error", () => {})
        .on("authentication", (ctx) => {
          if (
            ctx.method !== "publickey" ||
            ctx.username !== "demo" ||
            !ctx.key.data.equals(pub.getPublicSSH()) ||
            (ctx.signature && (!ctx.blob || pub.verify(ctx.blob, ctx.signature) !== true))
          )
            return ctx.reject();
          ctx.accept();
        })
        .on("ready", () => {
          client.on("session", (accept) =>
            accept().on("exec", (open, deny, info) => {
              if (info.command !== "shipmate-repair") return deny();
              const stream = open();
              let input = "";
              stream.on("data", (buf: Buffer) => {
                input += buf.toString();
              });
              stream.on("end", () => {
                const { kind, job, names } = JSON.parse(input);
                if (kind === "addWorkloads") additions.push(names);
                if (kind === "change") changes.push(job);
                if (kind === "terminal" || kind === "script") commands.push(job);
                const live = {
                  items: [
                    ["media", "running", "healthy"],
                    ["unselected", "exited", null],
                  ],
                  truncated: false,
                };
                const data =
                  kind === "check"
                    ? "unraid"
                    : kind === "settings"
                      ? [setting]
                      : kind === "terminal" || kind === "script"
                        ? {
                            exitCode: 0,
                            output: Buffer.from("two containers\nsecret=private\n").toString(
                              "base64",
                            ),
                          }
                        : kind === "overview"
                          ? {
                              inventory: live,
                              disks: [
                                {
                                  device: "sdc",
                                  bytes: 4000000,
                                  slot: "disk2",
                                  status: "DISK_DSBL",
                                },
                              ],
                              smart: { device: "sdc", available: true, exitCode: 0, pending: 2 },
                            }
                          : kind === "inventory"
                            ? live
                            : kind === "discover"
                              ? {
                                  containers: ["media", "unselected", ...(extra ? ["fresh"] : [])],
                                  ...(updated
                                    ? { workloads: { configured: 1, canManage: true, logs: true } }
                                    : {}),
                                }
                              : true;
                stream.write(JSON.stringify({ policy: report.policy, kind, data }));
                stream.exit(0);
                stream.end();
              });
            }),
          );
        });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("No address");
      const endpoint = {
        host: "127.0.0.1",
        port: address.port,
        username: "demo",
        hostKey: hostKey.public,
      };
      const wrong = { ...endpoint, hostKey: ssh2.utils.generateKeyPairSync("ed25519").public };
      expect((await api("POST", `${url}/connect`, wrong)).statusCode).toBe(409);
      const enabled = await api("POST", `${url}/connect`, endpoint);
      expect(enabled.statusCode, enabled.body).toBe(200);
      expect(enabled.json().hosts[0].ssh.enabled).toBe(true);
      expect((await api("POST", `${url}/discover`, {}, admin)).statusCode).toBe(403);
      expect((await api("POST", `${url}/discover`, {})).json().containers).toContain("unselected");
      await grant("inspect");
      expect(JSON.stringify(await tools()?.status())).not.toMatch(
        /unselected|interval|PRIVATE KEY/,
      );
      await grant("manage");
      const turn = tools();
      if (!turn) throw new Error("Missing tools");
      const status = JSON.stringify(await turn.status());
      expect(status).toContain("interval");
      expect(status).toContain("The connector reports Standard repairs");
      expect(status).not.toMatch(/digest|encrypted|unselected/);
      const scopes = `${url}/agents/captain`;
      const both = { checks: true, terminal: true };
      const inventory = { host: "tower", operation: "inventory" };
      const command = {
        host: "tower",
        operation: "terminal",
        command: "docker ps -a",
        topic: "docker",
      };
      expect(turn.hostSsh).toBe(false);
      expect((await api("PUT", scopes, both, admin)).statusCode).toBe(403);
      expect((await api("PUT", scopes, both)).statusCode).toBe(409);
      const advanced = { ...report, sshHostMode: "terminal" as const };
      await poll({ ...advanced, changes: false });
      expect(await tools()?.status({ host: "tower" })).toMatchObject([
        {
          sshAccess: { terminal: false },
          sshTerminalHint: expect.stringContaining("Copy combined setup command"),
        },
      ]);
      const blockedTerminal = await api("PUT", scopes, both);
      expect(blockedTerminal.statusCode).toBe(409);
      expect(blockedTerminal.body).toContain("Type TERMINAL once");
      await poll(advanced);
      expect(await tools()?.status({ host: "tower" })).toMatchObject([
        {
          sshTerminalHint: expect.stringContaining("already allows Host terminal"),
        },
      ]);
      await grant("inspect");
      expect((await api("PUT", scopes, both)).statusCode).toBe(409);
      await grant("manage");
      expect((await api("PUT", scopes, { ...both, checks: false })).statusCode).toBe(200);
      const terminalOnly = tools();
      if (!terminalOnly?.ssh) throw new Error("Expected a terminal grant");
      expect(await terminalOnly.status({ host: "tower" })).toMatchObject([
        {
          sshAccess: { checks: false, terminal: true },
          sshTerminalHint: undefined,
          sshChecksHint: expect.stringContaining("Automatic Docker and disk checks"),
          liveChecks: undefined,
        },
      ]);
      await expect(terminalOnly.ssh(inventory)).rejects.toThrow(/permission/);
      const proxy = await proxyFixture();
      try {
        const link = `${url}/proxy-manager`;
        const req = {
          host: "tower",
          operation: "proxy",
          domain: "printer.example.test",
          destination: "192.168.1.248",
        };
        await expect(terminalOnly.ssh(req)).rejects.toThrow(/Connect Nginx Proxy Manager/);
        expect((await api("PUT", link, proxy.input, admin)).statusCode).toBe(403);
        expect(proxy.calls).toHaveLength(0);
        const connected = await api("PUT", link, proxy.input);
        expect(connected.statusCode, connected.body).toBe(200);
        expect(connected.json().hosts[0].ssh.proxyManager.container).toBe("media");
        expect(connected.body).not.toMatch(/private-pass|private-test-session|internal-only/);
        const a = t.app.services.approvals;
        // A read-only question and the later repair use the same owner chat.
        const chat = (await api("POST", "/api/conversations", {})).json().conversation;
        const ws = await t.app.injectWS("/api/ws", { headers: { cookie } });
        const events: ServerEvent[] = [];
        ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString())));
        const send = (text: string) => {
          events.length = 0;
          ws.send(JSON.stringify({ type: "send", conversationId: chat.id, text }));
        };
        const done = () =>
          vi.waitFor(() => expect(events.some((e) => e.type === "status" && !e.busy)).toBe(true), {
            timeout: 7000,
          });
        try {
          proxy.row.forward_port = 80;
          const status = () =>
            fauxAssistantMessage([
              fauxToolCall("server_status", { host: "tower", skill: "repair" }),
            ]);
          t.faux.setResponses([
            status(),
            fauxAssistantMessage([
              fauxToolCall("server_ssh", {
                host: req.host,
                operation: req.operation,
                domain: req.domain,
              }),
            ]),
            fauxAssistantMessage("Inspection only."),
          ]);
          send("Read-only investigation. Where does printer.example.test on tower point?");
          await done();
          expect(proxy.calls.at(-1)).toBe("GET /api/nginx/proxy-hosts/18");
          expect(a.list(userId)).toHaveLength(0);
          t.faux.setResponses([
            status(),
            fauxAssistantMessage([fauxToolCall("server_ssh", req)]),
            (ctx) => {
              const message = ctx.messages.at(-1);
              const data = message?.role === "toolResult" ? message.content[0] : null;
              if (data?.type !== "text") throw new Error("Missing proxy plan");
              return fauxAssistantMessage([
                fauxToolCall("server_apply", {
                  planId: JSON.parse(data.text).planId,
                  reason: "Only the forwarding address changes. Preserve HTTP port 80 and SSL.",
                }),
              ]);
            },
            fauxAssistantMessage("Verified the destination."),
          ]);
          send("Now change the destination to 192.168.1.248. Keep the existing port and SSL.");
          await vi.waitFor(() => expect(a.list(userId)).toHaveLength(1), { timeout: 7000 });
          const approval = a.list(userId)[0];
          if (!approval) throw new Error("Missing proxy approval");
          expect(approval).toMatchObject({
            conversationId: chat.id,
            toolName: "server.proxy",
            everyTime: true,
            serverChange: { proxy: { scheme: "http", port: 80, to: req.destination } },
          });
          expect(proxy.writes).toEqual([]);
          a.decide(userId, approval.id, "allow");
          await done();
          expect(proxy.writes).toEqual([{ forward_host: req.destination }]);
          expect(proxy.row.forward_port).toBe(80);
          expect(proxy.row.ssl_forced).toBe(true);
          expect(JSON.stringify(events)).not.toMatch(
            /private-pass|private-test-session|internal-only/,
          );
          proxy.row.forward_host = "192.168.1.12";
          proxy.row.forward_port = 7125;
        } finally {
          ws.terminate();
        }
        await poll(advanced);
        for (const decision of ["deny", "changed", "unverified", "disconnect"]) {
          const agent = tools();
          if (!agent?.ssh) throw new Error("Missing Host terminal");
          const status = await agent.status({ host: "tower" });
          expect(status).toMatchObject([{ sshCapabilities: { proxy: true } }]);
          const plan = (await agent.ssh(req)) as { planId: string };
          const waiting = agent.apply(
            plan.planId,
            "Change only the default destination. Preserve port and SSL.",
          );
          await vi.waitFor(() => expect(a.list(userId)).toHaveLength(1));
          const card = a.list(userId)[0];
          if (!card) throw new Error("Missing proxy approval");
          expect(card.everyTime).toBe(true);
          expect(card.serverChange?.proxy).toMatchObject({
            domain: req.domain,
            from: proxy.row.forward_host,
            to: req.destination,
            port: 7125,
            certificateId: 7,
            forceSsl: true,
          });
          expect(JSON.stringify([plan, status, card])).not.toMatch(
            /private-pass|private-test-session|internal-only|other.example.test/,
          );
          const before = proxy.writes.length;
          if (decision === "changed") proxy.row.forward_port++;
          if (decision === "unverified") proxy.settings.offline = true;
          if (decision === "disconnect") {
            const disconnected = await t.app.inject({
              method: "PUT",
              url: link,
              headers: { cookie, "content-type": "application/json" },
              payload: "null",
            });
            expect(disconnected.statusCode, disconnected.body).toBe(200);
            expect(disconnected.json().hosts[0].ssh.proxyManager).toBeUndefined();
          }
          a.decide(userId, card.id, decision === "deny" ? "deny" : "allow");
          const result = await waiting;
          expect(result).toMatchObject({
            retry: false,
            outcome:
              decision === "deny"
                ? "declined"
                : decision === "unverified"
                  ? "unknown"
                  : "cancelled",
          });
          expect(JSON.stringify(result)).not.toContain("internal-only");
          expect(proxy.writes.slice(before)).toEqual(
            decision === "unverified" ? [{ forward_host: req.destination }] : [],
          );
          await expect(agent.apply(plan.planId, reason)).rejects.toThrow(/plan/);
          proxy.row.forward_port = 7125;
          proxy.row.forward_host = "192.168.1.12";
          proxy.row.meta = { nginx_online: true, nginx_err: "" };
          proxy.settings.offline = false;
        }
      } finally {
        proxy.close();
      }
      expect((await api("PUT", scopes, { ...both, terminal: false })).statusCode).toBe(200);
      const checks = tools();
      if (!checks?.ssh) throw new Error("Missing checks");
      await expect(checks.ssh(inventory)).rejects.toThrow(/server_status/);
      expect(await checks.status({ host: "tower" })).toMatchObject([
        {
          sshAccess: { checks: true, terminal: false },
          sshChecksHint: undefined,
          liveChecks: {
            outsideReport: [{ name: "unselected", state: "exited" }],
            disks: [{ device: "sdc" }],
            smart: { device: "sdc", pending: 2 },
          },
        },
      ]);
      await expect(
        checks.ssh({ host: "tower", operation: "proxy", domain: "printer.example.test" }),
      ).rejects.toThrow(/permission/);
      await expect(checks.status({ host: "tower", skill: "install" })).resolves.toMatchObject([
        {
          procedure: {
            skill: "install",
            platform: "unraid",
            refs: expect.arrayContaining([expect.stringContaining("docs.unraid.net")]),
          },
        },
      ]);
      await expect(checks.status({ skill: "install" })).rejects.toThrow(/host/);
      await expect(
        checks.status({ host: "tower", skill: "install", target: "media" }),
      ).rejects.toThrow(/host/);
      await expect(checks.research("tower", { app: "installed" })).resolves.toMatchObject({
        results: [{ name: "media", comparison: "unknown" }],
      });
      await expect(checks.ssh(inventory)).resolves.toMatchObject({ outsideReport: ["unselected"] });
      await expect(checks.ssh(command)).rejects.toThrow(/permission/);
      const bulk = { host: "tower", operation: "workloads", mode: "manage", all: true };
      const script = {
        host: "tower",
        operation: "script",
        script: 'read -r x\necho "$x"\n',
        stdin: "test\n",
        topic: "docker",
      };
      await expect(checks.ssh(script)).rejects.toThrow(/permission/);
      await expect(checks.ssh(bulk)).rejects.toThrow(/permission/);

      // Saving works with a discovery-only v0.6.10 connector. It must not
      // promote observed containers into any of the action or log paths.
      const find = async () => (await api("POST", `${url}/discover`, {})).json();
      const save = `${url}/workloads`;
      const first = await find();
      expect(first).toMatchObject({ watched: [], configured: 1, canManage: false });
      const selected = { binding: first.binding, mode: "monitor", names: ["unselected"] };
      expect((await api("PUT", save, selected, admin)).statusCode).toBe(403);
      for (const invalid of [
        { command: "anything" },
        { names: ["not a name"] },
        { names: ["a", "a"] },
        { names: Array.from({ length: 81 }, (_, i) => `c${i}`) },
      ])
        expect((await api("PUT", save, { ...selected, ...invalid })).statusCode).toBe(400);
      for (const invalid of [
        { names: ["media"] },
        { names: ["undiscovered"] },
        { mode: "manage" },
        { binding: "d".repeat(64) },
      ])
        expect((await api("PUT", save, { ...selected, ...invalid })).statusCode).toBe(409);
      const saved = await api("PUT", save, selected);
      expect(saved.statusCode, saved.body).toBe(200);
      expect(saved.body).not.toMatch(/encrypted|PRIVATE KEY|binding/);
      const observed = { name: "unselected", sshOnly: true, state: "exited" };
      expect(saved.json().hosts[0].targets).toEqual([
        { name: "media", state: "running" },
        observed,
      ]);
      expect((await api("PUT", save, selected)).statusCode).toBe(409);
      expect((await find()).watched).toEqual(["unselected"]);
      await poll(advanced);
      expect((await api("GET", "/api/servers")).json().hosts[0].targets).toContainEqual(observed);
      expect(await tools()?.status({ host: "tower" })).toMatchObject([
        {
          targets: [{ name: "media" }, observed],
          sshAccess: { checks: true, terminal: false },
          liveChecks: { outsideReport: [] },
        },
      ]);
      expect(await tools()?.status({ host: "tower", target: "unselected" })).toMatchObject({
        workload: observed,
      });
      expect(
        (await api("POST", `/api/servers/${id}/preview`, { target: "unselected", action: "start" }))
          .statusCode,
      ).not.toBe(200);
      expect(
        (await api("PUT", save, { ...selected, binding: (await find()).binding, names: [] })).json()
          .hosts[0].targets,
      ).toEqual([{ name: "media", state: "running" }]);
      expect(commands).toHaveLength(0);
      expect(additions).toHaveLength(0);
      updated = true;
      const capable = await find();
      expect(capable).toMatchObject({ canManage: true, logs: true });
      const managed = { ...selected, binding: capable.binding, mode: "manage" };
      expect((await api("PUT", save, managed)).statusCode).toBe(200);
      expect(additions).toEqual([["unselected"]]);
      expect((await api("PUT", save, managed)).statusCode).toBe(409);
      expect(additions).toHaveLength(1);
      updated = false;
      await poll({ ...advanced, policy: "d".repeat(64) });
      expect(await tools()?.status({ host: "tower" })).toMatchObject([
        {
          sshAccess: { checks: false, terminal: false },
          sshChecksHint: expect.stringContaining("connector configuration changed"),
          sshTerminalHint: expect.stringContaining("connector configuration changed"),
          liveChecks: undefined,
        },
      ]);
      await poll(advanced);
      for (const decision of ["deny", "allow", "revoke"] as const) {
        const grantResult = await api("PUT", scopes, both);
        expect(grantResult.statusCode, grantResult.body).toBe(200);
        const direct = tools();
        if (!direct?.ssh) throw new Error("Missing terminal plan");
        expect(direct.hostSsh).toBe(true);
        await direct.status({ host: "tower" });
        await expect(direct.ssh({ ...command, command: "a\nb" })).rejects.toThrow();
        const plan = (await direct.ssh(command)) as { planId: string };
        const pending = direct.apply(
          plan.planId,
          "Inspect the requested Docker inventory on this server.",
        );
        const a = t.app.services.approvals;
        await vi.waitFor(() => expect(a.list(userId)).toHaveLength(1));
        const card = a.list(userId)[0];
        if (!card) throw new Error("Missing command approval");
        expect(card.everyTime).toBe(true);
        expect(card.serverChange?.command).toBe(command.command);
        expect(card.summary).toContain("demo@127.0.0.1");
        if (decision === "revoke") await api("PUT", scopes, { checks: false, terminal: false });
        a.decide(userId, card.id, decision === "deny" ? "deny" : "allow");
        const result = await pending;
        expect(result).toMatchObject({
          outcome:
            decision === "deny" ? "declined" : decision === "revoke" ? "cancelled" : "completed",
        });
        if (decision === "allow") {
          expect(JSON.stringify(result)).toContain("two containers");
          expect(JSON.stringify(result)).not.toContain("private");
        }
        await expect(direct.apply(plan.planId, reason)).rejects.toThrow(/plan/);
      }
      expect(commands).toHaveLength(1);
      expect(commands[0]).toMatchObject({ command: command.command, version: report.version });
      expect(tools()?.hostSsh).toBe(false);
      expect((await api("PUT", scopes, both)).statusCode).toBe(200);
      const beforeUpgrade = tools();
      if (!beforeUpgrade?.ssh) throw new Error("Missing SSH grants");
      await beforeUpgrade.status({ host: "tower" });
      await expect(beforeUpgrade.ssh(script)).rejects.toThrow(/Update the host connector/);
      await expect(beforeUpgrade.ssh(bulk)).rejects.toThrow(/updated local connector/);
      const scripts = { ...advanced, sshScripts: true as const };
      await poll(scripts);
      updated = true;
      const approvals = t.app.services.approvals;
      const exercise = async (
        request: typeof bulk | typeof script,
        decision: "deny" | "allow" | "change" | "downgrade",
      ) => {
        const direct = tools();
        if (!direct?.ssh) throw new Error("Missing SSH grants");
        expect(await direct.status({ host: "tower" })).toMatchObject([
          { sshCapabilities: { scripts: true, monitor: true } },
        ]);
        const { planId } = (await direct.ssh(request)) as { planId: string };
        const waiting = direct.apply(
          planId,
          "Carry out the requested operation on the local test server.",
        );
        await vi.waitFor(() => expect(approvals.list(userId)).toHaveLength(1));
        const card = approvals.list(userId)[0];
        if (!card) throw new Error("Missing approval");
        expect(card.everyTime).toBe(true);
        if ("script" in request)
          expect(card.serverChange).toMatchObject({
            script: true,
            command: script.script,
            stdin: script.stdin,
          });
        else
          expect(card.serverChange?.workloads).toEqual({
            mode: request.mode,
            names: ["unselected"],
          });
        if (decision === "change") extra = true;
        if (decision === "downgrade") await poll(advanced);
        approvals.decide(userId, card.id, decision === "deny" ? "deny" : "allow");
        expect(await waiting).toMatchObject({
          outcome:
            decision === "allow" ? "completed" : decision === "deny" ? "declined" : "cancelled",
          retry: false,
        });
        await expect(direct.apply(planId, reason)).rejects.toThrow(/plan/);
        extra = false;
      };
      await exercise(script, "deny");
      await exercise(script, "downgrade");
      expect(commands).toHaveLength(1);
      await poll(scripts);
      await exercise(script, "allow");
      expect(commands).toHaveLength(2);
      expect(commands[1]).toMatchObject({ command: script.script, stdin: script.stdin });
      await exercise(bulk, "deny");
      await exercise(bulk, "change");
      expect(additions).toHaveLength(1);
      await exercise({ ...bulk, mode: "monitor" }, "allow");
      expect((await find()).watched).toEqual(["unselected"]);
      await exercise(bulk, "allow");
      expect(additions).toEqual([["unselected"], ["unselected"]]);
      expect((await find()).watched).toEqual([]);
      await api("PUT", scopes, { checks: false, terminal: false });
      await poll();
      const edit = { ...change, action: "configure", file: "prefs", field: "interval", value: 60 };
      await expect(turn.plan(edit)).rejects.toThrow(/Stop/);
      const stopped = { ...report, targets: [{ ...workload, state: "exited" }] };
      await poll(stopped);
      await expect(turn.plan({ ...edit, field: "other" })).rejects.toThrow(/listed/);
      await expect(turn.plan({ ...edit, value: true })).rejects.toThrow(/same type/);
      expect(Change.safeParse({ ...edit, field: "apiToken" }).success).toBe(false);
      expect(Change.safeParse({ ...edit, file: "/etc/config.json" }).success).toBe(false);
      for (const choice of ["deny", "allow", "forget"] as const) {
        const { planId } = (await turn.plan(edit)) as { planId: string };
        const apply = turn.apply(
          planId,
          "Change the refresh interval with the reviewed owner settings.",
        );
        await vi.waitFor(() => expect(approvals.list(userId)).toHaveLength(1));
        const card = approvals.list(userId)[0];
        if (!card) throw new Error("Missing approval");
        expect(card.serverChange?.impact).toContain("30 → 60");
        if (choice === "forget") await api("POST", `${url}/forget`, {});
        approvals.decide(userId, card.id, choice === "deny" ? "deny" : "allow");
        expect((await poll(stopped)).json().job).toBeNull();
        expect(await apply).toMatchObject({
          outcome: choice === "deny" ? "declined" : choice === "allow" ? "completed" : "cancelled",
        });
      }
      const journal = await t.app.services.hosts.journal.page(id, {
        filter: "repairs",
        q: "prefs / interval",
      });
      expect(journal.entries.map((row) => row.outcome).sort()).toEqual([
        "cancelled",
        "completed",
        "declined",
      ]);
      expect(JSON.stringify(journal)).not.toContain(setting.digest);
      expect(JSON.stringify(journal)).not.toContain("30 → 60");
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({ change: edit, digest: setting.digest });
    } finally {
      server.close();
      await api("POST", `${url}/forget`, {});
      await grant("off");
    }
  }, 75000);

  it("cannot reuse plans, change targets or keep permission while waiting", async () => {
    for (const scenario of ["deny", "revoked", "replaced", "upgraded", "always"]) {
      await grant("manage");
      await poll();
      const turn = tools();
      if (!turn) throw new Error("Missing tools");
      const { planId } = (await turn.plan(change)) as { planId: string };
      await expect(tools()?.apply(planId, reason)).rejects.toThrow(/plan/);
      const apply = turn.apply(planId, reason);
      const approvals = t.app.services.approvals;
      await vi.waitFor(() => expect(approvals.list(userId)).toHaveLength(1));
      if (scenario === "revoked") await grant("off");
      if (scenario === "replaced")
        await poll({ ...report, targets: [{ ...workload, identity: "c".repeat(64) }] });
      if (scenario === "upgraded") await poll({ ...report, version: "7.2.4" });
      approvals.decide(
        userId,
        approvals.list(userId)[0]?.id ?? "",
        scenario === "deny" || scenario === "always" ? scenario : "allow",
      );
      expect(await apply).toMatchObject({
        outcome: scenario === "deny" || scenario === "always" ? "declined" : "cancelled",
      });
      await expect(turn.apply(planId, reason)).rejects.toThrow(/plan/);
      expect((await poll()).json().job).toBeNull();
    }
    await api("DELETE", `/api/hosts/${id}`);
    expect((await poll()).statusCode).toBe(401);
  });
});

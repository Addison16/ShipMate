import { monitorDefaults, type ServerDetail } from "@shipmate/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, testApp } from "../testing.js";
import { FailureTracker, IncidentTracker, offlineFinding, type Reading } from "./monitor.js";
import { type Change, type Report, validateChange } from "./policy.js";

const media = {
  name: "sm-preview",
  identity: "f".repeat(64),
  managed: true,
  image: "stefanprodan/podinfo:6.11.1",
  state: "running",
  ports: [18989],
};
const down = {
  ...media,
  state: "exited",
  exitCode: 1,
  oomKilled: false,
  finishedAt: "2026-12-13T17:22:22.111Z",
};
const image = "stefanprodan/podinfo:6.11.2";
const example: Report = {
  version: "7.2.3",
  platform: "unraid",
  changes: true,
  backups: true,
  diagnostics: false,
  images: [media.image, image],
  targets: [media],
  autoRestart: [media.name],
  policy: "8".repeat(64),
  usedPorts: [18989],
};
const change = { host: "tower", target: media.name, action: "start" } as const;
describe("maintenance conditions", () => {
  it("requires consistent crash evidence and a previously running container", () => {
    const sample = (updates: Partial<typeof down> = {}, gap = 10000, initial = media) => {
      const watch = new FailureTracker();
      const read = (target: Report["targets"][number], at: number): Reading => ({
        at,
        report: { ...example, targets: [target] },
        findings: [],
      });
      const allowed = new Set([media.name]);
      watch.sample(read(initial, 0), allowed);
      watch.sample(read({ ...down, ...updates }, gap), allowed);
      watch.sample(read({ ...down, ...updates }, gap * 2), allowed);
      return watch.sample(read({ ...down, ...updates }, gap * 3), allowed);
    };
    expect(sample()).toEqual([down]);
    for (const value of [
      { exitCode: 0 },
      { exitCode: 137 },
      { exitCode: 143 },
      { oomKilled: true },
      { identity: "e".repeat(64) },
      { finishedAt: "" },
    ])
      expect(sample(value)).toEqual([]);
    expect(sample({}, 10000, down)).toEqual([]);
    expect(sample({}, 5000)).toEqual([]);
    expect(sample({}, 47000)).toEqual([]);
  });
  it("holds incidents across a disconnect and clears only on reports", () => {
    const monitor = new IncidentTracker();
    const disk = { ...offlineFinding, code: "disk" };
    expect(monitor.sample([disk], example).raised).toHaveLength(1);
    expect(monitor.sample([disk], example).raised).toHaveLength(0);
    expect(monitor.sample([offlineFinding]).resolved).toHaveLength(0);
    expect(monitor.sample([offlineFinding]).raised).toHaveLength(0);
    expect(monitor.sample([], example).resolved).toEqual([offlineFinding]);
    expect(monitor.sample([], { ...example, diskUsedPercent: 12 }).resolved).toEqual([disk]);
  });
  it("does not send recovery notices for missing measurements", () => {
    const monitor = new IncidentTracker();
    const alerts = [
      ...["cpu", "load", "memory"].map((code) => ({ ...offlineFinding, code })),
      ...["exit", "oom", "crash_loop", "unhealthy"].map((code) => ({
        ...offlineFinding,
        code,
        target: media.name,
      })),
    ];
    monitor.sample(alerts, example);
    expect(
      monitor.sample([], {
        ...example,
        availableMiB: 200,
        targets: [{ ...media, state: "exited" }],
      }).resolved,
    ).toEqual([]);
    expect(
      monitor.sample([], {
        ...example,
        cpuCount: 4,
        cpuPercent: 20,
        load: 1,
        totalMiB: 4000,
        availableMiB: 3000,
        targets: [{ ...media, oomKilled: false, restarts: 0, health: "healthy" }],
      }).resolved,
    ).toEqual(alerts);
  });
  it("requires explicit capabilities, avoids port collisions and checks the image family", () => {
    const update: Change = { ...change, action: "update", image };
    expect(validateChange(example, update)).toMatchObject({ identity: media.identity });
    for (const r of [
      { backups: false },
      { images: [image] },
      { targets: [{ ...media, managed: false }] },
      { native: true },
    ])
      expect(() => validateChange({ ...example, ...r }, update)).toThrow();
    expect(() =>
      validateChange({ ...example, native: true }, { ...change, action: "restart" }),
    ).toThrow(/restart/);
    expect(() =>
      validateChange(example, {
        ...change,
        action: "launch",
        image,
        target: "sm-second",
        hostPort: 18989,
        containerPort: 9898,
      }),
    ).toThrow();
    expect(() => validateChange(example, { ...change, action: "rollback" })).toThrow();
  });
});

describe.skipIf(!TEST_DATABASE_URL)("owner server centre", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let id = "",
    cookie = "",
    admin = "",
    token = "",
    owner = "",
    crewId = "";
  let vendorOK = true;
  const notice = vi.fn(async () => {});
  const api = (method: "PUT" | "GET" | "POST", url: string, payload?: object, as = cookie) =>
    t.app.inject({ method, url, headers: { cookie: as }, ...(payload ? { payload } : {}) });
  const dashboard = async () =>
    ((await api("GET", "/api/servers")).json().hosts as ServerDetail[])[0];
  const poll = async (report = example, result?: object) => {
    const reply = await t.app.inject({
      method: "POST",
      url: "/api/host-connector/poll",
      headers: { authorization: `Bearer ${token}` },
      payload: { report, ...(result ? { result } : {}) },
    });
    expect(reply.statusCode).toBe(200);
    return reply.json().job;
  };
  const path = () => `/api/crew/captain/hosts/${id}`;
  const protect = (protectedTargets: string[]) =>
    api("PUT", `/api/servers/${id}/settings`, {
      protectedTargets,
      notes: "Keep the proxy running",
    });
  const enable = async (restartTargets: string[] = []) =>
    api("PUT", `${path()}/maintenance`, { monitor: true, investigate: true, restartTargets });
  const tools = () => {
    const turn = t.app.services.hosts.forTurn({
      userId: owner,
      crew: { id: crewId, slug: "captain", name: "Captain" },
      active: async () => true,
      conversationId: "test",
    });
    if (!turn) throw new Error("No tools");
    return turn;
  };
  beforeAll(async () => {
    t = await testApp(TEST_DATABASE_URL as string, {
      web: {
        lookup: async () => ["93.184.216.34"],
        fetch: async (url, init) => {
          const link = new URL(String(url));
          if (link.hostname === "api.github.com") {
            expect(new Headers(init?.headers).get("accept")).toBe("application/vnd.github+json");
            return Response.json({
              draft: false,
              prerelease: !vendorOK,
              html_url: "https://github.com/stefanprodan/podinfo/releases/tag/6.11.2",
              tag_name: "6.11.2",
              body: "A verified release",
            });
          }
          return new Response(
            "Version 7.2.3 docker start media docker stop media docker restart media Bridge template appdata docker container start [OPTIONS] docker container stop [OPTIONS] docker container create [OPTIONS] docker container rename CONTAINER NEW_NAME docker container inspect [OPTIONS] docker run -p 9898:9898 stefanprodan/podinfo",
            { headers: { "content-type": "text/html" } },
          );
        },
      },
    });
    const first = await api("POST", "/api/setup", {
      email: "owner@example.com",
      displayName: "Owner",
      password: "correct horse",
    });
    cookie = String(first.headers["set-cookie"]).split(";")[0] ?? "";
    owner = first.json().user.id;
    crewId = (await t.app.services.crew.row("captain")).id;
    await api("POST", "/api/users", {
      email: "other@example.com",
      displayName: "Other",
      password: "correct horse",
      role: "admin",
    });
    admin =
      String(
        (
          await api(
            "POST",
            "/api/auth/login",
            { email: "other@example.com", password: "correct horse" },
            "",
          )
        ).headers["set-cookie"],
      ).split(";")[0] ?? "";
    ({ id, token } = (
      await api("POST", "/api/hosts", { name: "tower", platform: "unraid" })
    ).json());
    t.app.services.hosts.setNotifier(notice);
    await poll();
  });
  afterAll(async () => {
    await t?.app.close();
  });
  it("keeps dashboard, profiles, notes and automatic policy owner-only", async () => {
    for (const place of ["/api/servers", `/api/servers/${id}/software`])
      expect((await api("GET", place, undefined, admin)).statusCode).toBe(403);
    expect((await api("PUT", `${path()}/maintenance`, {}, admin)).statusCode).toBe(403);
    expect((await enable()).statusCode).toBe(403);
    expect(
      (await api("GET", `/api/servers/${id}/software`)).json().profiles.length,
    ).toBeGreaterThan(5);
    await api("PUT", path(), { access: "inspect" });
    expect((await enable([media.name])).statusCode).toBe(409);
    await api("PUT", path(), { access: "manage" });
    expect((await enable(["unknown"])).statusCode).toBe(409);
    expect((await protect([media.name])).statusCode).toBe(200);
    expect((await enable([media.name])).statusCode).toBe(409);
    await expect(tools().plan(change)).rejects.toThrow(/protected/);
    const status = await tools().status();
    expect(status).toMatchObject([
      { notes: "Keep the proxy running", protectedTargets: [media.name] },
    ]);
    for (const text of [JSON.stringify(status), JSON.stringify(await dashboard())]) {
      expect(text).not.toContain(token);
      expect(text).not.toContain(media.identity);
      expect(text).not.toContain(example.policy);
    }
    await protect([]);
  });
  it("keeps investigations scoped and private while retaining linked outcomes", async () => {
    const root = `/api/servers/${id}`;
    const send = (payload: object, secret = token) =>
      t.app.inject({
        method: "POST",
        url: "/api/host-connector/metrics",
        headers: { authorization: `Bearer ${secret}` },
        payload,
      });
    const batch = (ok: boolean) => ({
      checks: [{ kind: "endpoint", name: media.name, ok, status: ok ? 200 : 503, ms: 12 }],
      unavailable: [],
    });
    expect((await send(batch(false), "invalid")).statusCode).toBe(401);
    expect((await send({ ...batch(true), token: "forbidden" })).statusCode).toBe(400);
    expect((await send(batch(false))).statusCode).toBe(200);
    await poll();
    const issueId = (await dashboard())?.findings.find((f) => f.code === "endpoint")?.issueId;
    expect(issueId).toBeTruthy();
    const focus = { host: "tower", code: "endpoint", target: media.name };
    const route = `${root}/investigate?target=${media.name}&code=endpoint`;
    for (const url of [route, `${root}/weekly`, "/api/servers/companion.py"])
      expect((await api("GET", url, undefined, admin)).statusCode).toBe(403);
    expect((await api("GET", "/api/servers/companion.py")).body).toContain("def heartbeat");
    expect(
      (
        await api("POST", `${root}/history`, {
          issueId,
          summary: "private action",
          target: media.name,
          outcome: "repaired",
        })
      ).statusCode,
    ).toBe(200);
    await send(batch(true));
    await poll();
    expect((await api("GET", route)).statusCode).toBe(409);
    await send(batch(false));
    await poll();
    expect((await api("GET", route)).body).toContain("private action");
    const agent = await tools().status(focus);
    expect(agent).toMatchObject({
      investigation: {
        finding: { code: "endpoint" },
        runbook: { links: expect.any(Array) },
        previous: [{ repairs: [] }],
      },
    });
    expect(JSON.stringify(agent)).not.toContain("private action");
    expect(JSON.stringify(agent)).not.toContain(media.identity);
    await expect(tools().status({ ...focus, host: "other" })).rejects.toThrow(/access/);
    expect(await tools().status({ host: "tower", target: media.name })).toMatchObject({
      sensor: { status: 503 },
    });
    expect((await api("GET", `${root}/weekly`)).json().summary).toContain("1 still open");
    const pref = { base: monitorDefaults, policy: { ...monitorDefaults, cpu: 82 } };
    expect((await api("PUT", `${root}/monitoring`, pref, admin)).statusCode).toBe(403);
    expect(
      (
        await api("PUT", `${root}/monitoring`, {
          ...pref,
          policy: { ...monitorDefaults, weekly: true },
        })
      ).statusCode,
    ).toBe(409);
    expect((await api("PUT", `${root}/monitoring`, pref)).statusCode).toBe(200);
    expect((await api("PUT", `${root}/monitoring`, pref)).statusCode).toBe(409);
    expect((await dashboard())?.monitoring?.previous).toEqual(monitorDefaults);
    await api("PUT", `${root}/monitoring`, { base: pref.policy, policy: monitorDefaults });
    await send(batch(true));
    await poll();
    await send({ retire: true });
    await poll();
  });
  it("requires upstream evidence for updates, and pins recovery to the reviewed record", async () => {
    const input = { app: "podinfo", target: media.name, version: "6.11.2" };
    expect((await api("POST", `/api/servers/${id}/software`, input)).json().plan).toMatchObject({
      comparison: "newer",
    });
    expect(await tools().research("tower", input)).toMatchObject({ image });
    const update = { ...change, action: "update", image };
    vendorOK = false;
    await expect(tools().plan(update)).rejects.toThrow(/verify/);
    vendorOK = true;
    expect(await tools().plan(update)).toMatchObject({ version: example.version, change: update });
    const work = { ...media, rollback: "stop" as const, recoveryId: "d".repeat(64) };
    await poll({ ...example, targets: [work] });
    const turn = tools();
    const plan = (await turn.plan({ ...change, action: "rollback" })) as { planId: string };
    await poll({ ...example, targets: [{ ...work, recoveryId: "3".repeat(64) }] });
    await expect(turn.apply(plan.planId, "Reverse the recent start as requested")).rejects.toThrow(
      /changed/,
    );
    await poll();
  });
  it("deduplicates alerts and permits a single documented automatic start with both opt-ins", async () => {
    expect((await enable([media.name])).statusCode).toBe(200);
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    const failed = { ...example, targets: [down] };
    try {
      const maintenance = { ...monitorDefaults, quietUntil: now + 60000 };
      const prefs = `/api/servers/${id}/monitoring`;
      expect(
        (await api("PUT", prefs, { base: monitorDefaults, policy: maintenance })).statusCode,
      ).toBe(200);
      await poll();
      for (let i = 0; i < 4; i++) {
        now += 10000;
        expect(await poll(failed)).toBeNull();
      }
      expect(notice).not.toHaveBeenCalled();
      expect(
        (await t.app.services.hosts.journal.page(id, { filter: "open" })).entries[0]?.target,
      ).toBe(media.name);
      await poll();
      expect(
        (await api("PUT", prefs, { base: maintenance, policy: monitorDefaults })).statusCode,
      ).toBe(200);
      await poll();
      for (let i = 0; i < 3; i++) {
        now += 10000;
        expect(await poll(failed)).toBeNull();
      }
      const job = await vi.waitFor(async () => {
        const pending = await poll(failed);
        expect(pending).toMatchObject({
          change,
          automatic: true,
          exitCode: 1,
          finishedAt: down.finishedAt,
          identity: media.identity,
        });
        return pending;
      });
      expect(await poll(failed)).toBeNull();
      expect(notice.mock.calls).toHaveLength(1);
      const issueId = (await dashboard())?.findings.find((f) => f.code === "exit")?.issueId;
      expect(issueId).toEqual(expect.any(String));
      await poll(example, { id: job.id, ok: true });
      await vi.waitFor(async () => {
        const rows = (await dashboard())?.history ?? [];
        expect(notice.mock.calls).toHaveLength(3);
        expect(rows.map((x) => x.kind).sort()).toEqual(["action", "alert", "recovery"]);
        expect(rows.find((x) => x.kind === "alert")?.summary).toContain("code 1");
      });
      const journal = await t.app.services.hosts.journal.page(id, { filter: "repairs" });
      expect(journal.entries[0]).toMatchObject({
        summary: expect.stringContaining("Automatic start"),
        outcome: "completed",
        issueId,
      });
      expect(t.app.services.approvals.list(owner)).toHaveLength(0);
      await poll();
      for (let i = 0; i < 3; i++) {
        now += 10000;
        await poll({ ...failed, targets: [{ ...down, finishedAt: "2026-12-13T17:23:22.111Z" }] });
      }
      await vi.waitFor(async () =>
        expect((await dashboard())?.history.some((x) => x.summary.includes("Six-hour"))).toBe(true),
      );
      const recurrence = (await dashboard())?.findings.find((f) => f.code === "exit")?.issueId;
      expect(recurrence).toEqual(expect.any(String));
      expect(recurrence).not.toBe(issueId);
      const blocked = await t.app.services.hosts.journal.page(id, {
        filter: "repairs",
        issueId: recurrence,
      });
      expect(blocked.entries).toMatchObject([{ outcome: "blocked", issueId: recurrence }]);
      expect(await poll(failed)).toBeNull();
      await protect([media.name]);
      expect((await dashboard())?.agents[0]?.policy.restartTargets).toEqual([]);
      await api("PUT", path(), { access: "off" });
      expect((await dashboard())?.agents).toHaveLength(0);
    } finally {
      clock.mockRestore();
    }
  });
});

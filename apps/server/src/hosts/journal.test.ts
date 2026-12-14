import { randomUUID } from "node:crypto";
import type { ServerJournalPage } from "@shipmate/core";
import { serverJournal } from "@shipmate/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL, testApp } from "../testing.js";
import { ServerJournal } from "./journal.js";
import type { Report } from "./policy.js";

describe.skipIf(!TEST_DATABASE_URL)("persistent server history", () => {
  let app: Awaited<ReturnType<typeof testApp>>["app"];
  let owner = "",
    admin = "";
  const call = (path: string, payload?: object, cookie = owner) =>
    app.inject({
      method: payload ? "POST" : "GET",
      url: path,
      headers: { cookie },
      ...(payload ? { payload } : {}),
    });
  const pair = async (name: string) =>
    (await call("/api/hosts", { name, platform: "unraid" })).json() as {
      id: string;
      token: string;
    };
  const report: Report = {
    platform: "unraid",
    version: "7.2.3",
    changes: false,
    policy: "a".repeat(64),
    targets: [],
    diagnostics: false,
    images: [],
  };
  const poll = async (token: string, fields: Partial<Report>) => {
    const response = await app.inject({
      method: "POST",
      url: "/api/host-connector/poll",
      headers: { authorization: `Bearer ${token}` },
      payload: { report: { ...report, ...fields } },
    });
    expect(response.statusCode).toBe(200);
  };
  const page = async (path: string) => {
    const resp = await call(path);
    expect(resp.statusCode).toBe(200);
    return resp.json<ServerJournalPage>();
  };
  beforeAll(async () => {
    ({ app } = await testApp(TEST_DATABASE_URL as string));
    const password = "correct horse";
    const setup = await call("/api/setup", {
      displayName: "Owner",
      email: "owner@example.com",
      password,
    });
    owner = String(setup.headers["set-cookie"]).split(";")[0] ?? "";
    const login = { email: "admin@example.com", password };
    await call("/api/users", { ...login, displayName: "Admin", role: "admin" });
    admin =
      String((await call("/api/auth/login", login, "")).headers["set-cookie"]).split(";")[0] ?? "";
  });
  afterAll(async () => {
    await app?.close();
  });

  it("records independent warning, escalation, recovery and recurrence without alerts or agent access", async () => {
    const { id, token } = await pair("tower");
    const url = `/api/servers/${id}/history`;
    const journal = app.services.hosts.journal;
    await Promise.all([poll(token, { diskUsedPercent: 90 }), poll(token, { diskUsedPercent: 91 })]);
    const [initial] = (await page(url)).entries;
    expect(initial).toMatchObject({ kind: "issue", severity: "warning", endedAt: null });
    await poll(token, { diskUsedPercent: 96 });
    await poll(token, { diskUsedPercent: 99 });
    await poll(token, {});
    expect((await page(url)).entries.map((e) => e.kind).sort()).toEqual(["escalation", "issue"]);
    const fresh = new ServerJournal(app.services.db);
    await fresh.sample(id);
    await fresh.sample(id);
    expect((await page(`${url}?filter=open`)).entries).toHaveLength(2);
    await poll(token, { diskUsedPercent: 97 });
    const work = randomUUID();
    await journal.attempt(id, work, "server", "A repair");
    await journal.result(id, work, "failed");
    expect((await page(`${url}?filter=repairs`)).entries[0]?.outcome).toBe("failed");
    expect((await page(`${url}?filter=open`)).entries).toMatchObject([
      { id: initial?.id, severity: "critical" },
    ]);
    await poll(token, { diskUsedPercent: 87 });
    expect((await page(`${url}?filter=open`)).entries).toHaveLength(1);
    await poll(token, { diskUsedPercent: 60 });
    expect((await page(`${url}?filter=open`)).entries).toHaveLength(0);
    expect((await page(`${url}?filter=cleared`)).entries).toHaveLength(2);
    const history = await page(url);
    expect(
      history.entries.filter((row) => row.kind === "recovery" && row.issueId === initial?.id),
    ).toHaveLength(1);
    expect(JSON.stringify(history)).not.toContain(token);
    expect(JSON.stringify(history)).not.toContain(report.policy);
    await poll(token, { diskUsedPercent: 90 });
    expect((await page(`${url}?filter=open`)).entries[0]?.id).not.toBe(initial?.id);
  });

  it("keeps each occurrence, its notes and its export together even after the same fault returns", async () => {
    const { id, token } = await pair("timeline");
    const other = await pair("another");
    const path = `/api/servers/${id}/history`;
    const activeId = async () =>
      (await app.services.hosts.dashboard())
        .find((h) => h.id === id)
        ?.findings.find((f) => f.code === "disk")?.issueId;
    await poll(token, { diskUsedPercent: 88 });
    await poll(other.token, { diskUsedPercent: 90 });
    const issueId = await activeId();
    expect(issueId).toEqual(expect.any(String));
    const timeline = `${path}?issueId=${issueId}`;
    const note = { issueId, summary: "Moved old backups", target: "server", outcome: "repaired" };
    const foreign = `/api/servers/${other.id}/history`;
    expect((await call(foreign, note)).statusCode).toBe(404);
    expect((await call(`${foreign}?issueId=${issueId}`)).statusCode).toBe(404);
    expect((await call(`${foreign}/download?issueId=${issueId}`)).statusCode).toBe(404);
    expect((await call(path, { ...note, target: "unrelated" })).statusCode).toBe(400);
    expect((await call(path, { ...note, issueId: "invalid" })).statusCode).toBe(400);
    expect((await call(timeline, undefined, admin)).statusCode).toBe(403);
    await poll(token, { diskUsedPercent: 97 });
    const added = await call(path, note);
    expect(added.statusCode).toBe(200);
    const noteId = added.json().id;
    expect((await call(path, { ...note, issueId: noteId })).statusCode).toBe(404);
    expect((await page(timeline)).issue).toMatchObject({
      id: issueId,
      endedAt: null,
      severity: "critical",
    });
    await poll(token, { diskUsedPercent: 65 });
    await poll(token, { diskUsedPercent: 95 });
    const nextId = await activeId();
    expect(nextId).not.toBe(issueId);
    expect((await page(`${path}?issueId=${nextId}`)).entries).toHaveLength(1);
    expect(
      (await call(path, { ...note, summary: "Checked after recovery", outcome: "follow-up" }))
        .statusCode,
    ).toBe(200);
    const first = await page(timeline);
    expect(first.issue?.endedAt).toEqual(expect.any(String));
    expect(first.entries.map((r) => r.kind).sort()).toEqual([
      "escalation",
      "issue",
      "note",
      "note",
      "recovery",
    ]);
    expect(first.entries.find((r) => r.id === noteId)).toMatchObject(note);
    expect((await page(`${timeline}&filter=repairs`)).entries).toHaveLength(2);
    const download = await call(`${path}/download?issueId=${issueId}`);
    expect(download.body).toContain("Moved old backups");
    expect(download.body).toContain("Checked after recovery");
    expect(download.body).not.toContain(nextId);
    expect((await call("/api/servers")).body).not.toContain(note.summary);
  });

  it("holds sustained warnings through a missing baseline and records a single recovery on a healthy report", async () => {
    const { id, token } = await pair("processor");
    const path = `/api/servers/${id}/history`;
    await poll(token, { cpuPercent: 99 });
    await poll(token, { cpuPercent: 98 });
    await poll(token, {});
    await poll(token, { cpuPercent: 100 });
    expect((await page(path)).entries).toMatchObject([
      { summary: "Sustained CPU usage", endedAt: null },
    ]);
    await poll(token, { cpuPercent: 23 });
    expect((await page(`${path}?filter=cleared`)).entries).toHaveLength(1);
  });
  it("keeps owner-only notes separate from live findings and limits access to the selected server", async () => {
    const { id, token } = await pair("storage");
    const other = await pair("other");
    const path = `/api/servers/${id}/history`;
    const note = { summary: "Replaced a fan on the shelf", target: "server", outcome: "repaired" };
    await poll(token, { diskUsedPercent: 99 });
    expect((await call(path, undefined, admin)).statusCode).toBe(403);
    expect((await call(`${path}/download`, undefined, admin)).statusCode).toBe(403);
    expect((await call(path, note, admin)).statusCode).toBe(403);
    expect((await call(path, { ...note, summary: "  " })).statusCode).toBe(400);
    expect((await call(path, { ...note, kind: "recovery" })).statusCode).toBe(400);
    expect((await call(path, note)).statusCode).toBe(200);
    expect((await page(`${path}?filter=open`)).entries).toHaveLength(1);
    expect((await page(`${path}?filter=repairs&q=FAN`)).entries).toMatchObject([note]);
    expect((await page(`/api/servers/${other.id}/history`)).entries).toHaveLength(0);
    expect((await call("/api/servers/missing/history")).statusCode).toBe(404);
    expect((await call("/api/servers")).body).not.toContain(note.summary);
    expect(JSON.stringify(await app.services.audit.list({ limit: 15 }))).not.toContain(
      note.summary,
    );
    expect((await call(`${path}?month=2026-13`)).statusCode).toBe(400);
    expect((await call(`${path}?before=invalid`)).statusCode).toBe(400);
  });

  it("keeps older months, migrates the old feed once and streams every page with tied timestamps", async () => {
    const { id } = await pair("archive");
    const path = `/api/servers/${id}/history`;
    const legacy = [
      { at: "2025-12-31T23:59:59.999Z", kind: "alert" as const, summary: "Old record" },
    ];
    for (let i = 0; i < 2; i++) await app.services.hosts.journal.importRecent(id, legacy);
    expect((await page(path)).entries).toMatchObject([{ kind: "legacy", summary: "Old record" }]);
    await app.services.db.insert(serverJournal).values(
      Array.from({ length: 263 }, (_, i) => ({
        kind: "repair" as const,
        hostId: id,
        at: new Date("2026-01-01T00:00:00.000Z"),
        summary: `Service check ${i}`,
        outcome: "completed",
      })),
    );
    const ids = new Set<string>();
    let cursor: string | null = null;
    do {
      const result: ServerJournalPage = await page(
        `${path}?month=2026-01${cursor ? `&before=${encodeURIComponent(cursor)}` : ""}`,
      );
      for (const row of result.entries) {
        expect(ids.has(row.id)).toBe(false);
        ids.add(row.id);
      }
      cursor = result.next;
    } while (cursor);
    expect(ids.size).toBe(263);
    const download = await call(`${path}/download?month=2026-01`);
    expect(download.statusCode).toBe(200);
    expect(download.headers["cache-control"]).toBe("no-store");
    expect(download.headers["content-disposition"]).toContain("archive-history-2026-01.txt");
    expect(download.body.match(/Service check /g)).toHaveLength(263);
    expect(download.body).not.toContain("Old record");
    expect((await call(`${path}/download`)).body).toContain("Old record");
  });
});

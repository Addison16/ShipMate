import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { redact, ServerLog } from "./server-log.js";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

describe("Shipmate's own log", () => {
  it("hides keys and passwords", () => {
    const out = redact(
      'login {"password":"hunter2"} Bearer abcdefghijk sk-ant-api03-ABCDEFGH token=xyz123 https://bob:pw@example.com 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawq',
    );
    expect(out).not.toMatch(/hunter2|abcdefghijk|ABCDEFGH|xyz123|bob:pw|AAHdqTcv/);
    expect(out).toContain('"password":"[hidden]"');
  });

  it("hides whole values, even with spaces, and keeps JSON lines valid", () => {
    const json = redact(
      `${JSON.stringify({
        level: 50,
        msg: 'provider failed: password="correct horse battery staple"',
        headers: { authorization: "Bearer abcdefghijklmnop" },
      })}\n`,
    );
    expect(json.endsWith("\n")).toBe(true);
    const parsed = JSON.parse(json);
    expect(parsed.level).toBe(50);
    expect(parsed.headers.authorization).toBe("[hidden]");
    expect(parsed.msg).toBe('provider failed: password="[hidden]"');
    expect(json).not.toMatch(/horse|abcdefghijklmnop/);
    expect(redact("Authorization: Basic dXNlcjpwYXNz more words")).toBe("Authorization: [hidden]");
    expect(redact("password='two words' then")).toBe("password='[hidden]' then");
  });

  it("keeps lines across files, filters problems, and remembers starts", () => {
    const log = new ServerLog(mkdtempSync(join(tmpdir(), "shipmate-log-")));
    log.append(JSON.stringify({ level: 30, time: 1, msg: "Server listening" }));
    log.append(
      JSON.stringify({
        level: 60,
        time: 2,
        msg: "uncaught error",
        err: {
          type: "TypeError",
          message: "x is undefined",
          stack: "TypeError: x is undefined\n    at y",
        },
      }),
    );
    log.append("not json at all");
    expect(log.lines().map((l) => l.level)).toEqual(["info", "fatal", "info"]);
    const [fatal] = log.lines({ problems: true });
    expect(fatal).toMatchObject({ level: "fatal", message: "uncaught error: x is undefined" });
    expect(fatal?.detail).toContain("at y");
    expect(log.text()).toContain("FATAL uncaught error");

    log.recordStart({ kind: "unknown", version: "1" });
    log.recordStart({ kind: "unexpected", detail: "Error: boom token=abc123" });
    const starts = log.restarts();
    expect(starts.map((r) => r.kind)).toEqual(["unexpected", "unknown"]);
    expect(starts[0]?.detail).toBe("Error: boom token=[hidden]");
  });
});

const db = TEST_DATABASE_URL;
describe.skipIf(!db)("Settings > Logs", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let owner = "";
  let member = "";
  beforeAll(async () => {
    t = await testApp(db as string);
    const res = await t.app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { email: "o@example.com", displayName: "Addison", password: "correct horse" },
    });
    owner = String(res.headers["set-cookie"]).split(";")[0] ?? "";
    await t.app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie: owner },
      payload: {
        email: "m@example.com",
        displayName: "Sam",
        password: "correct horse",
        role: "admin",
      },
    });
    const login = await t.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "m@example.com", password: "correct horse" },
    });
    member = String(login.headers["set-cookie"]).split(";")[0] ?? "";
    const log = new ServerLog(t.config.dirs.root);
    log.append(JSON.stringify({ level: 50, time: Date.now(), msg: "something broke" }));
    log.recordStart({ kind: "clean", version: "0.5.1" });
  });
  afterAll(async () => {
    await t?.app.close();
  });

  it("shows the owner the log and starts, and offers it as a file", async () => {
    const res = await t.app.inject({
      method: "GET",
      url: "/api/logs?problems=1",
      headers: { cookie: owner },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().lines).toEqual([
      expect.objectContaining({ level: "error", message: "something broke" }),
    ]);
    expect(res.json().restarts).toEqual([
      expect.objectContaining({ kind: "clean", version: "0.5.1" }),
    ]);
    const file = await t.app.inject({
      method: "GET",
      url: "/api/logs/download",
      headers: { cookie: owner },
    });
    expect(file.headers["content-disposition"]).toMatch(/attachment; filename="shipmate-log-/);
    expect(file.body).toContain("ERROR something broke");
  });

  it("is for the owner only", async () => {
    expect(member).not.toBe("");
    const res = await t.app.inject({
      method: "GET",
      url: "/api/logs",
      headers: { cookie: member },
    });
    expect(res.statusCode).toBe(403);
  });
});

import { execSync } from "node:child_process";
import {
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { CrewManifest, type ServerEvent, withFullAccess } from "@shipmate/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fullAccessCliTools, fullAccessGuard } from "./claude-cli-turn.js";
import { limitedShell } from "./limited-shell.js";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

const root = process.getuid?.() === 0;

describe("full access for the coordinator", () => {
  const captain = CrewManifest.parse({
    name: "Captain",
    role: "coordinator",
    model: "default",
    tools: ["read"],
    mcp: ["memory"],
    captain: true,
    fullAccess: true,
  });

  it("gives the coordinator every tool and server, and only the coordinator", () => {
    const m = withFullAccess(captain, ["memory", "time", "github"], { askShell: false });
    expect(m).toMatchObject({
      tools: [],
      mcp: ["memory", "time", "github"],
      helpers: true,
      autoApproveSkills: true,
      approval: "auto",
    });
    // Without a limited user, only shell commands still ask.
    const asking = withFullAccess(captain, [], { askShell: true });
    expect(asking.approval).toBe("ask");
    expect(asking.allow).toContain("mcp__*");
    expect(asking.allow).not.toContain("bash");
    // Turned off, or not the coordinator: unchanged.
    const off = { ...captain, fullAccess: false };
    expect(withFullAccess(off, ["github"], { askShell: false })).toBe(off);
    const crew = { ...captain, captain: false };
    expect(withFullAccess(crew, ["github"], { askShell: false })).toBe(crew);
  });

  it("keeps Claude Code to the crew files, and crew.yaml read only", () => {
    const data = mkdtempSync(join(tmpdir(), "shipmate-full-"));
    const cwd = join(data, "captain", "cli-workspace");
    const bosun = join(data, "bosun");
    for (const d of [cwd, join(bosun, "skills"), join(bosun, "memory")]) {
      mkdirSync(d, { recursive: true });
    }
    const files = {
      readWrite: [join(bosun, "CREW.md"), join(bosun, "skills")],
      readOnly: [join(bosun, "crew.yaml")],
    };
    expect(fullAccessCliTools(cwd, files, ["github"])).toEqual(
      expect.arrayContaining([
        `Edit(/${bosun}/CREW.md)`,
        `Read(/${bosun}/crew.yaml)`,
        `Edit(/${bosun}/skills/**)`,
        "mcp__shipmate",
        "mcp__github",
      ]),
    );
    expect(fullAccessCliTools(cwd, files)).not.toContain(`Edit(/${bosun}/crew.yaml)`);
    const { command } = fullAccessGuard(cwd, files).hooks[0] ?? { command: "" };
    const run = (tool_name: string, tool_input: object) => {
      try {
        execSync(command, { input: JSON.stringify({ tool_name, tool_input }), stdio: "pipe" });
        return "ok";
      } catch (err) {
        return `blocked ${(err as { status: number }).status}`;
      }
    };
    expect(run("Edit", { file_path: join(bosun, "CREW.md") })).toBe("ok");
    expect(run("Write", { file_path: join(bosun, "skills", "s", "SKILL.md") })).toBe("ok");
    expect(run("Read", { file_path: join(bosun, "crew.yaml") })).toBe("ok");
    expect(run("Write", { file_path: "notes.md" })).toBe("ok");
    expect(run("mcp__shipmate__bash", { command: "ls" })).toBe("ok");
    expect(run("Edit", { file_path: join(bosun, "crew.yaml") })).toBe("blocked 2");
    expect(run("Read", { file_path: join(bosun, "memory", "u.md") })).toBe("blocked 2");
    expect(run("Read", { file_path: join(data, ".secret") })).toBe("blocked 2");
    expect(run("Grep", { pattern: "x", path: bosun })).toBe("blocked 2");
    expect(run("Bash", { command: "cat /data/.secret" })).toBe("blocked 2");
  });

  it.skipIf(!root)("runs commands as the limited user, away from Shipmate's secrets", async () => {
    const data = mkdtempSync(join(tmpdir(), "shipmate-shell-"));
    chmodSync(data, 0o755);
    const crew = join(data, "crew", "captain");
    mkdirSync(join(crew, "memory"), { recursive: true, mode: 0o755 });
    chmodSync(join(data, "crew"), 0o755);
    writeFileSync(join(crew, "CREW.md"), "# Captain\n");
    writeFileSync(join(crew, "memory", "addison.md"), "private\n", { mode: 0o644 });
    writeFileSync(join(data, ".secret"), "key", { mode: 0o644 });
    // Codex's home belongs to the Codex user (1500); the shell user must not read its sign-in.
    const codex = join(data, "codex");
    mkdirSync(codex, { mode: 0o755 });
    writeFileSync(join(codex, "auth.json"), "{}", { mode: 0o644 });
    chownSync(codex, 1500, 1500);
    chownSync(join(codex, "auth.json"), 1500, 1500);
    const before = process.env.SHIPMATE_DATA_DIR;
    const beforeCodex = process.env.CODEX_HOME;
    process.env.SHIPMATE_DATA_DIR = data;
    process.env.CODEX_HOME = codex;
    try {
      // Never the Codex user itself.
      expect(limitedShell({ SHIPMATE_CLI_UID: "1500", SHIPMATE_SHELL_UID: "1500" })).toBeNull();
      const shell = limitedShell({ SHIPMATE_CLI_UID: "1500", SHIPMATE_SHELL_UID: "1501" });
      expect(shell).not.toBeNull();
      const out = async (command: string) => {
        let text = "";
        const { exitCode } = await (shell as NonNullable<typeof shell>).exec(command, crew, {
          onData: (b) => {
            text += b.toString();
          },
          env: { PATH: process.env.PATH ?? "/usr/bin:/bin", DATABASE_URL: "postgres://x" },
        });
        return { exitCode, text };
      };
      expect((await out("id -u")).text.trim()).toBe("1501");
      expect((await out(`cat ${codex}/auth.json`)).exitCode).not.toBe(0);
      expect((await out("cat CREW.md")).text).toContain("# Captain");
      expect((await out("cat ../../.secret")).exitCode).not.toBe(0);
      expect((await out("cat memory/addison.md")).exitCode).not.toBe(0);
      expect((await out("touch new-file")).exitCode).not.toBe(0);
      expect((await out("env")).text).not.toContain("DATABASE_URL");
    } finally {
      if (before === undefined) delete process.env.SHIPMATE_DATA_DIR;
      else process.env.SHIPMATE_DATA_DIR = before;
      if (beforeCodex === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = beforeCodex;
    }
  });

  it("has no limited shell without a shell user", () => {
    expect(limitedShell({})).toBeNull();
  });
});

const db = TEST_DATABASE_URL;

describe.skipIf(!db)("the coordinator with full access, through the Bridge", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let cookie = "";
  const api = (method: "GET" | "POST" | "PUT", url: string, body?: unknown) =>
    t.app.inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as object } : {}),
      headers: { cookie },
    });
  const yaml = async (slug: string) =>
    (await api("GET", `/api/crew/${slug}`)).json().crew.manifestYaml as string;
  const until = async (check: () => boolean, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (check()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("timed out");
  };
  /** Run tool calls as the Captain; returns each tool result's text and the turn's events. */
  const tools = async (calls: Array<[string, Record<string, unknown>]>) => {
    const results: string[] = [];
    t.faux.setResponses([
      ...calls.map(([name, args]) => fauxAssistantMessage([fauxToolCall(name, args as never)])),
      (context) => {
        for (const m of context.messages) {
          if (m.role === "toolResult") {
            results.push(m.content.map((c) => (c.type === "text" ? c.text : "")).join(""));
          }
        }
        return fauxAssistantMessage("Done.");
      },
    ]);
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString()) as ServerEvent));
    ws.send(JSON.stringify({ type: "send", conversationId: conv.id, text: "go" }));
    await until(() => events.some((e) => e.type === "status" && !e.busy));
    ws.terminate();
    return { results, events, id: conv.id };
  };

  beforeAll(async () => {
    t = await testApp(db as string);
    const res = await api("POST", "/api/setup", {
      email: "owner@example.com",
      displayName: "Addison",
      password: "correct horse",
    });
    cookie = String(res.headers["set-cookie"]).split(";")[0] ?? "";
    await api("PUT", "/api/settings", { defaultModel: "faux/m" });
    await api("PUT", "/api/crew/captain", {
      manifestYaml: (await yaml("captain")).replace(/^model: .*$/m, "model: faux/m"),
    });
    await api("POST", "/api/crew", {
      slug: "galley",
      name: "Galley",
      role: "recipes",
      persona: "# Galley\n",
    });
  });
  afterAll(async () => {
    await t?.app.close();
  });

  it("starts new installs with full access", async () => {
    expect(await yaml("captain")).toMatch(/^fullAccess: true$/m);
  });

  it("turns it on for existing installs once, and leaves an owner's choice alone", async () => {
    const on = await yaml("captain");
    await api("PUT", "/api/crew/captain", {
      manifestYaml: on.replace(/^fullAccess: true\n/m, ""),
    });
    expect(await yaml("captain")).not.toMatch(/fullAccess/);
    await t.app.services.crew.boot();
    expect(await yaml("captain")).toMatch(/^fullAccess: true$/m);

    await api("PUT", "/api/crew/captain", {
      manifestYaml: on.replace(/^fullAccess: true$/m, "fullAccess: false"),
    });
    await t.app.services.crew.boot();
    expect(await yaml("captain")).toMatch(/^fullAccess: false$/m);
    // However the key is written.
    await api("PUT", "/api/crew/captain", {
      manifestYaml: on.replace(/^fullAccess: true$/m, '"fullAccess": false'),
    });
    await t.app.services.crew.boot();
    expect(await yaml("captain")).toMatch(/^"fullAccess": false$/m);
    await api("PUT", "/api/crew/captain", { manifestYaml: on });
  });

  it("lets the coordinator change other crew files, but not their settings or memories", async () => {
    const galley = join(t.config.dirs.crew, "galley");
    mkdirSync(join(galley, "memory"), { recursive: true });
    writeFileSync(join(galley, "memory", "secret.md"), "private\n");
    const { results, events } = await tools([
      ["read", { path: join(galley, "CREW.md") }],
      ["write", { path: join(galley, "CREW.md"), content: "# Galley\n\nBake bread.\n" }],
      ["write", { path: join(galley, "crew.yaml"), content: "name: x\n" }],
      ["read", { path: join(galley, "memory", "secret.md") }],
      ["read", { path: join(t.config.dirs.root, ".secret") }],
    ]);
    expect(results[0]).toContain("# Galley");
    expect(readFileSync(join(galley, "CREW.md"), "utf8")).toContain("Bake bread.");
    expect(results[2]).toMatch(/edit_crew_member/);
    expect(readFileSync(join(galley, "crew.yaml"), "utf8")).toContain("name: Galley");
    expect(results[3]).toMatch(/not one of the files/);
    expect(results[4]).toMatch(/not one of the files/);
    // Ordinary tools run without approval cards.
    expect(events.some((e) => e.type === "approval_request")).toBe(false);
    expect(existsSync(join(galley, "CREW.md"))).toBe(true);
  });

  it("keeps useful failure reasons after reload without preserving private paths or file contents", async () => {
    const dir = join(t.config.dirs.crew, "captain");
    writeFileSync(join(dir, "private-note.txt"), "confidential contents");
    const { id, results } = await tools([
      ["read", { path: "private-note.txt" }],
      ["read", { path: "private-missing.txt" }],
      ["read", { path: "private-note.txt", offset: 999 }],
      ["read", { path: join(t.config.dirs.root, ".secret") }],
      ["read", { path: "." }],
    ]);
    expect(results[0]).toContain("confidential contents");
    const messages = (await api("GET", `/api/conversations/${id}/messages`)).json().messages;
    const saved = messages.at(-1).meta.tools;
    expect(saved).toEqual([
      "read",
      ...["File not found", "past the end", "allowed folders", "directory"].map((reason) => ({
        toolName: "read",
        isError: true,
        summary: expect.stringContaining(reason),
      })),
    ]);
    expect(JSON.stringify(saved)).not.toMatch(/private-|confidential|\.secret|999/);
  });

  it("goes back to its own settings when the owner turns it off", async () => {
    const on = await yaml("captain");
    await api("PUT", "/api/crew/captain", {
      manifestYaml: on.replace(/^fullAccess: true$/m, "fullAccess: false"),
    });
    const galley = join(t.config.dirs.crew, "galley");
    const { results } = await tools([["read", { path: join(galley, "CREW.md") }]]);
    expect(results[0]).toMatch(/Only files inside/);
    await api("PUT", "/api/crew/captain", { manifestYaml: on });
  });
});

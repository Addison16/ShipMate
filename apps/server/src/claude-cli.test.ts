import { execSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { CrewManifest, type ServerEvent } from "@shipmate/core";
import { claudeCliArgs, claudeCliBilling, rateLimitOf, runClaudeCli } from "@shipmate/crew";
import type { Db } from "@shipmate/db";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ClaudeCliTurns,
  cliAllowedTools,
  cliModelFromRef,
  onCrewDefault,
  workspaceCliTools,
  workspaceGuard,
} from "./claude-cli-turn.js";
import { chatGptProvider } from "./services/chatgpt.js";
import { callCost } from "./services/usage.js";
import { TEST_DATABASE_URL, tasksSettled, testApp } from "./testing.js";

const db = TEST_DATABASE_URL;

/**
 * A stand-in for the `claude` binary: prints stream-json like `claude -p --output-format
 * stream-json --verbose --include-partial-messages`, logs each call to $FAKE_CLAUDE_LOG.
 * Prompts containing "hang" never finish; "fail" ends in an error result.
 */
const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const log = (o) => process.env.FAKE_CLAUDE_LOG && fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify(o) + "\\n");
if (args[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }
if (args[0] === "auth") {
  const ok = process.env.FAKE_CLAUDE_SIGNED_IN !== "0";
  console.log(JSON.stringify({ loggedIn: ok, authMethod: ok ? "claude.ai" : "none" }, null, 2));
  process.exit(ok ? 0 : 1);
}
let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (prompt += c));
process.stdin.on("end", () => {
  const at = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const resume = at("--resume");
  const sid = resume || "sess-" + Math.random().toString(36).slice(2, 8);
  log({ args, cwd: process.cwd(), prompt, pid: process.pid, leaked: Object.keys(process.env).filter((k) => k.startsWith("SHIPMATE_")) });
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
  out({ type: "system", subtype: "init", session_id: sid, model: "claude-fake-1", tools: ["Read"], ...(process.env.FAKE_CLAUDE_KEY_SOURCE === "omit" ? {} : { apiKeySource: process.env.FAKE_CLAUDE_KEY_SOURCE || "none" }) });
  if (prompt.includes("hang")) { setInterval(() => {}, 1000); return; }
  // "route <slug> <task>": call Shipmate's delegate tool over the MCP server in --mcp-config.
  const mcp = at("--mcp-config");
  if (prompt.startsWith("route ")) {
    const srv = mcp ? JSON.parse(mcp).mcpServers.shipmate : null;
    const say = (id, text) => out({ type: "assistant", session_id: sid, message: { id, content: [{ type: "text", text }] } });
    if (!srv) {
      say("m1", "No tools.");
      out({ type: "result", subtype: "success", is_error: false, result: "No tools.", session_id: sid, total_cost_usd: 0, usage: {} });
      return;
    }
    const rpc = async (method, params, id) => {
      const res = await fetch(srv.url, { method: "POST", headers: { ...srv.headers, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", ...(id ? { id } : {}), method, params }) });
      if (res.status === 202) return null;
      const body = await res.text();
      // Long tool calls come back as a stream with keep-alives, then one data event.
      if ((res.headers.get("content-type") ?? "").includes("event-stream")) return JSON.parse(body.split(String.fromCharCode(10)).find((l) => l.startsWith("data: ")).slice(6));
      return JSON.parse(body);
    };
    (async () => {
      const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } }, 1);
      await rpc("notifications/initialized", {});
      const list = await rpc("tools/list", {}, 2);
      const names = list.result.tools.map((t) => t.name).sort().join(",");
      const [, crew, ...task] = prompt.trim().split(" ");
      say("m1", "Routing to " + crew + ".");
      out({ type: "assistant", session_id: sid, message: { id: "m2", content: [{ type: "tool_use", id: "tu9", name: "mcp__shipmate__delegate", input: { crew, task: task.join(" ") } }] } });
      const r = await rpc("tools/call", { name: "delegate", arguments: { crew, task: task.join(" ") } }, 3);
      const reply = r.result.content[0].text;
      out({ type: "user", session_id: sid, message: { content: [{ type: "tool_result", tool_use_id: "tu9", content: reply, is_error: r.result.isError }] } });
      const final = "Wrapped up (" + init.result.serverInfo.name + ": " + names + "): " + reply;
      say("m3", final);
      out({ type: "result", subtype: "success", is_error: false, result: final, session_id: sid, total_cost_usd: 0.001, usage: { input_tokens: 1, output_tokens: 1 } });
    })();
    return;
  }
  // "shell <command>": run it with Shipmate's sandboxed bash tool, as in a Shipyard project.
  if (prompt.startsWith("shell ")) {
    const srv = mcp ? JSON.parse(mcp).mcpServers.shipmate : null;
    const rpc = async (method, params, id) => {
      const res = await fetch(srv.url, { method: "POST", headers: { ...srv.headers, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", ...(id ? { id } : {}), method, params }) });
      if (res.status === 202) return null;
      const body = await res.text();
      if ((res.headers.get("content-type") ?? "").includes("event-stream")) return JSON.parse(body.split(String.fromCharCode(10)).find((l) => l.startsWith("data: ")).slice(6));
      return JSON.parse(body);
    };
    (async () => {
      await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } }, 1);
      const list = await rpc("tools/list", {}, 2);
      const names = list.result.tools.map((t) => t.name).sort().join(",");
      const r = await rpc("tools/call", { name: "bash", arguments: { command: prompt.slice(6).trim() } }, 3);
      const final = "tools: " + names + " | bash: " + r.result.content.map((c) => c.text).join("");
      out({ type: "assistant", session_id: sid, message: { id: "m1", content: [{ type: "text", text: final }] } });
      out({ type: "result", subtype: "success", is_error: false, result: final, session_id: sid, total_cost_usd: 0.001, usage: { input_tokens: 1, output_tokens: 1 } });
    })();
    return;
  }
  if (prompt.includes("slow")) {
    setTimeout(() => {
      out({ type: "assistant", session_id: sid, message: { id: "m1", content: [{ type: "text", text: "Finished slowly" }] } });
      out({ type: "result", subtype: "success", is_error: false, result: "Finished slowly", session_id: sid, total_cost_usd: 0.001, usage: { input_tokens: 1, output_tokens: 1 } });
    }, 1500);
    return;
  }
  if (prompt.includes("meter")) {
    out({ type: "rate_limit_event", session_id: sid, uuid: "r1", rate_limit_info: { status: "allowed_warning", resetsAt: 1900000000, utilization: 0.83 } });
    out({ type: "assistant", session_id: sid, message: { id: "m1", usage: { input_tokens: 10, cache_read_input_tokens: 4000, cache_creation_input_tokens: 990, output_tokens: 1000 }, content: [{ type: "tool_use", id: "tu1", name: "Read", input: {} }] } });
    out({ type: "assistant", session_id: sid, parent_tool_use_id: "tu1", message: { id: "h1", usage: { input_tokens: 99999, output_tokens: 1 }, content: [] } });
    out({ type: "assistant", session_id: sid, message: { id: "m2", usage: { input_tokens: 20, cache_read_input_tokens: 5000, cache_creation_input_tokens: 980, output_tokens: 2000 }, content: [{ type: "text", text: "Measured" }] } });
    out({ type: "result", subtype: "success", is_error: false, result: "Measured", session_id: sid, total_cost_usd: 0.01, usage: { input_tokens: 30, output_tokens: 3000 }, modelUsage: { "claude-haiku-fake": { inputTokens: 5, contextWindow: 100000 }, "claude-fake-1": { inputTokens: 30, cacheReadInputTokens: 9000, contextWindow: 200000 } } });
    return;
  }
  if (prompt.includes("fail")) {
    out({ type: "result", subtype: "success", is_error: true, result: "Invalid API key · Please run /login", session_id: sid, total_cost_usd: 0, usage: {} });
    return;
  }
  const delta = (text) => out({ type: "stream_event", parent_tool_use_id: null, session_id: sid, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
  delta("Hello ");
  delta("there");
  out({ type: "assistant", session_id: sid, message: { id: "m1", content: [{ type: "text", text: "Hello there" }] } });
  out({ type: "assistant", session_id: sid, message: { id: "m1", content: [{ type: "tool_use", id: "tu1", name: "Read", input: { file_path: "notes.md" } }] } });
  out({ type: "user", session_id: sid, message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: "the notes", is_error: false }] } });
  if (prompt.includes("save it")) {
    // Write's input carries the file's text as a plain string under "content".
    out({ type: "assistant", session_id: sid, message: { id: "m1", content: [{ type: "tool_use", id: "tu2", name: "Write", input: { file_path: "haiku.txt", content: "old pond\\nfrog leaps in" } }] } });
    out({ type: "user", session_id: sid, message: { content: [{ type: "tool_result", tool_use_id: "tu2", content: [{ type: "text", text: "File created" }], is_error: false }] } });
  }
  // No partial deltas for this one: the full message carries the text.
  out({ type: "assistant", session_id: sid, message: { id: "m2", content: [{ type: "text", text: "Done: " + prompt.trim() }] } });
  out({ type: "result", subtype: "success", is_error: false, result: "Hello there\\n\\nDone: " + prompt.trim(), session_id: sid, total_cost_usd: 0.0123, usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 7 }, modelUsage: { "claude-fake-1": {} } });
});
`;

const dir = mkdtempSync(join(tmpdir(), "shipmate-fake-claude-"));
const fakeBin = join(dir, "claude");
const logFile = join(dir, "calls.jsonl");
writeFileSync(fakeBin, FAKE_CLAUDE);
chmodSync(fakeBin, 0o755);

interface Call {
  args: string[];
  cwd: string;
  prompt: string;
  pid: number;
  leaked: string[];
}
const calls = (): Call[] =>
  existsSync(logFile)
    ? readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Call)
    : [];

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const until = async (check: () => Promise<boolean> | boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
};

describe("claude-code-cli backend: manifest and runner", () => {
  it("keeps existing manifests valid and defaults to OpenCode", () => {
    const m = CrewManifest.parse({ name: "A", role: "b", model: "faux/m" });
    expect(m.backend).toBe("opencode");
    expect(m.cli).toBeUndefined();
    const c = CrewManifest.parse({
      name: "A",
      role: "b",
      model: "claude-code/sonnet",
      backend: "claude-code-cli",
      cli: { allowedTools: ["Read", "Bash(git *)"] },
    });
    expect(c.cli).toEqual({ allowedTools: ["Read", "Bash(git *)"], permissionMode: "dontAsk" });
    expect(() =>
      CrewManifest.parse({ name: "A", role: "b", model: "x/y", backend: "x" }),
    ).toThrow();
    expect(cliModelFromRef("claude-code/opus")).toBe("opus");
    expect(cliModelFromRef("openai/gpt-5.5")).toBeUndefined();
  });

  it("allows Claude Code's sub agent tool only when helpers are on", () => {
    const off = cliAllowedTools("/data/crew/a", ["Edit"], false);
    expect(off).not.toContain("Task");
    expect(off).not.toContain("Agent");
    const on = cliAllowedTools("/data/crew/a", ["Edit", "Task"], false, true);
    expect(on).toEqual(expect.arrayContaining(["Edit", "Task", "Agent"]));
    expect(on.filter((r) => r === "Task")).toHaveLength(1);
  });

  it("runs crew on the crew default where the default does", () => {
    const folder = (model: string, backend?: "opencode" | "claude-code-cli") =>
      ({
        slug: "galley",
        dir: "/tmp/galley",
        manifest: CrewManifest.parse({ name: "Galley", role: "meals", model, backend }),
      }) as unknown as Parameters<typeof onCrewDefault>[0];
    // The Claude subscription as the crew default moves default crew onto the CLI.
    const moved = onCrewDefault(folder("default"), "claude-code/sonnet").manifest;
    expect(moved).toMatchObject({ backend: "claude-code-cli", model: "claude-code/sonnet" });
    // A provider default leaves them on pi; a crew member with its own model is left alone.
    expect(onCrewDefault(folder("default"), "openai/gpt-5.5").manifest.backend).toBe("opencode");
    const own = folder("openai/gpt-5.5");
    expect(onCrewDefault(own, "claude-code/sonnet")).toBe(own);
    // A CLI crew member on the default takes a Claude default's model.
    expect(
      onCrewDefault(folder("default", "claude-code-cli"), "anthropic/claude-sonnet-5-5").manifest
        .model,
    ).toBe("anthropic/claude-sonnet-5-5");
  });

  it("builds a print-mode command line with a conservative permission mode", () => {
    const args = claudeCliArgs({
      appendSystemPrompt: "# Persona",
      resume: "abc",
      settings: { model: "sonnet", allowedTools: ["Read", "Edit"] },
    });
    expect(args.slice(0, 4)).toEqual(["-p", "--output-format", "stream-json", "--verbose"]);
    expect(args).toContain("--include-partial-messages");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    expect(args[args.indexOf("--model") + 1]).toBe("sonnet");
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("Read,Edit");
    expect(args[args.indexOf("--append-system-prompt") + 1]).toBe("# Persona");
    expect(args[args.indexOf("--resume") + 1]).toBe("abc");
    expect(args).not.toContain("--dangerously-skip-permissions");
  });

  it("reads how full the context is and the plan's limit from the CLI's own output", async () => {
    const r = await runClaudeCli({ bin: fakeBin, cwd: dir, prompt: "meter" });
    // The last main-agent call (a helper's inner call is skipped), against the main model's window.
    expect(r.context).toEqual({ tokens: 20 + 5000 + 980 + 2000, window: 200000 });
    expect(r.rateLimit).toEqual({
      status: "allowed_warning",
      resetsAt: 1900000000 * 1000,
      utilization: 0.83,
    });
    const plain = await runClaudeCli({ bin: fakeBin, cwd: dir, prompt: "hi" });
    expect(plain.context).toBeNull();
    expect(plain.rateLimit).toBeNull();
  });

  it("accepts rate limit info in other shapes and ignores junk", () => {
    expect(rateLimitOf({ status: "rejected", resetsAt: 1900000000000, utilization: 100 })).toEqual({
      status: "rejected",
      resetsAt: 1900000000000,
      utilization: 1,
    });
    expect(rateLimitOf({ status: "allowed" })).toEqual({
      status: "allowed",
      resetsAt: null,
      utilization: null,
    });
    expect(rateLimitOf({ status: "nope" })).toBeNull();
    expect(rateLimitOf(null)).toBeNull();
  });

  it("streams a run and reports usage", async () => {
    const events: string[] = [];
    const r = await runClaudeCli({
      bin: fakeBin,
      cwd: dir,
      prompt: "hi",
      onEvent: (e) => events.push(e.type === "text" ? `text:${e.text}` : e.type),
    });
    expect(events).toEqual([
      "init",
      "text:Hello ",
      "text:there",
      "tool_start",
      "tool_end",
      "text:Done: hi",
    ]);
    expect(r).toMatchObject({
      isError: false,
      costUsd: 0.0123,
      model: "claude-fake-1",
      apiKeySource: "none",
      usage: { input: 100, output: 20, cacheRead: 5, cacheWrite: 7 },
    });
    expect(r.sessionId).toMatch(/^sess-/);
  });

  it("tells subscription runs from API-key runs", async () => {
    const run = (source?: string) =>
      runClaudeCli({
        bin: fakeBin,
        cwd: dir,
        prompt: "hi",
        env: {
          ...process.env,
          ANTHROPIC_API_KEY: "",
          ...(source ? { FAKE_CLAUDE_KEY_SOURCE: source } : {}),
        },
      });
    expect(claudeCliBilling(await run())).toBe("subscription");
    const keyed = await run("ANTHROPIC_API_KEY");
    expect(keyed.apiKeySource).toBe("ANTHROPIC_API_KEY");
    expect(claudeCliBilling(keyed)).toBe("api");
    // Older CLIs do not report a source: an API key in the environment decides.
    expect(claudeCliBilling(await run("omit"))).toBe("subscription");
    const old = await runClaudeCli({
      bin: fakeBin,
      cwd: dir,
      prompt: "hi",
      env: { ...process.env, FAKE_CLAUDE_KEY_SOURCE: "omit", ANTHROPIC_API_KEY: "sk-test" },
    });
    expect(claudeCliBilling(old)).toBe("api");
  });

  it("prices subscription calls at API rates without counting them as spend", () => {
    const usage = {
      input: 1_000_000,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 1_000_000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    // ChatGPT-plan models are registered at zero cost; the estimate uses OpenAI's API prices.
    const plan = chatGptProvider({ accessToken: async () => "", configures: () => false })
      .getModels()
      .find((m) => m.cost.input === 0 && m.id.startsWith("gpt-"));
    expect(plan).toBeDefined();
    const c = callCost(plan as NonNullable<typeof plan>, usage);
    expect(c.billing).toBe("subscription");
    expect(c.costMicroUsd).toBe(0);
    expect(c.apiEquivalentMicroUsd).toBeGreaterThan(0);
    // The Claude Code CLI's own reported cost is the estimate; on an API key it is spend.
    const cli = { provider: "claude-code", id: "opus", cost: usage.cost } as unknown as Parameters<
      typeof callCost
    >[0];
    const reported = { ...usage, cost: { ...usage.cost, total: 0.25 } };
    expect(callCost(cli, reported)).toEqual({
      billing: "subscription",
      costMicroUsd: 0,
      apiEquivalentMicroUsd: 250_000,
    });
    expect(callCost(cli, reported, "api")).toEqual({
      billing: "api",
      costMicroUsd: 250_000,
      apiEquivalentMicroUsd: 0,
    });
  });

  it("refuses Shipyard work without Shipmate's sandboxed tools", async () => {
    const turns = new ClaudeCliTurns(null as unknown as Db);
    const input = {
      conv: { id: "c", projectId: "p", sessionFiles: {} },
      folder: { slug: "s", dir, persona: "", manifest: { name: "Scribe" } },
    } as unknown as Parameters<ClaudeCliTurns["turn"]>[0];
    await expect(turns.turn(input)).rejects.toThrow(/Shipyard/);
    await expect(
      turns.turn({ ...input, workspace: { dir, prompt: "# Shipyard project" } }),
    ).rejects.toThrow(/Shipyard/);
  });

  it("works in a Shipyard workspace with its shell off and the repo's settings ignored", async () => {
    const log = join(dir, "workspace-turn.log");
    const ws = mkdtempSync(join(tmpdir(), "shipmate-ws-"));
    const bin = process.env.SHIPMATE_CLAUDE_BIN;
    const logVar = process.env.FAKE_CLAUDE_LOG;
    process.env.SHIPMATE_CLAUDE_BIN = fakeBin;
    process.env.FAKE_CLAUDE_LOG = log;
    const db = { update: () => ({ set: () => ({ where: async () => {} }) }) };
    const turns = new ClaudeCliTurns(db as unknown as Db);
    try {
      await turns.turn({
        user: { id: "u", displayName: "Addison", role: "owner" },
        conv: { id: "c", projectId: "p", sessionFiles: {} },
        folder: {
          slug: "artificer",
          dir,
          persona: "",
          manifest: CrewManifest.parse({
            name: "Artificer",
            slug: "artificer",
            role: "software engineer",
            backend: "claude-code-cli",
            model: "claude-code/sonnet",
            cli: { permissionMode: "bypassPermissions", allowedTools: ["Bash(npm *)", "Read"] },
          }),
        },
        prompt: "fix the bug",
        memoryIndex: "",
        stream: () => ({ id: "s", text: "" }),
        usage: { userId: "u", crewMemberId: "m", conversationId: "c", routineId: null },
        mcpConfig: JSON.stringify({ mcpServers: {} }),
        workspace: { dir: ws, prompt: "# Shipyard project" },
        emit: () => {},
        record: () => {},
      } as unknown as Parameters<ClaudeCliTurns["turn"]>[0]);
    } finally {
      for (const [k, v] of [
        ["SHIPMATE_CLAUDE_BIN", bin],
        ["FAKE_CLAUDE_LOG", logVar],
      ] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    const call = JSON.parse(readFileSync(log, "utf8").trim().split("\n")[0] ?? "{}") as {
      args: string[];
      cwd: string;
    };
    const at = (flag: string) => call.args[call.args.indexOf(flag) + 1];
    expect(call.cwd).toBe(ws);
    // "Allow all tools" would reach outside the project; the shell goes to the sandbox instead.
    expect(at("--permission-mode")).toBe("dontAsk");
    expect(at("--disallowedTools")?.split(",")).toContain("Bash");
    expect(at("--setting-sources")).toBe("user");
    expect(call.args).toContain("--strict-mcp-config");
    const allowed = at("--allowedTools")?.split(",") ?? [];
    expect(allowed).toContain("mcp__shipmate");
    expect(allowed).not.toContain("Bash(npm *)");
    expect(at("--append-system-prompt")).toContain("mcp__shipmate__bash");
    // The guard hook runs before every tool call, so other settings cannot widen the rules.
    const hooks = JSON.parse(at("--settings") ?? "{}").hooks.PreToolUse;
    expect(hooks[0]).toMatchObject({ matcher: "*" });
    expect(hooks[0].hooks[0].command).toContain(ws);
  });

  it("allows file tools only inside the workspace", () => {
    const tools = workspaceCliTools(
      "/data/shipyard/app",
      ["Bash", "KillShell", "Read", "PowerShell", "mcp__notes", "WebFetch(domain:example.com)"],
      true,
      ["github"],
    );
    expect(tools).toEqual([
      "Read(//data/shipyard/app/**)",
      "Edit(//data/shipyard/app/**)",
      "WebSearch",
      "WebFetch",
      "mcp__notes",
      "WebFetch(domain:example.com)",
      "Task",
      "Agent",
      "mcp__shipmate",
      "mcp__github",
    ]);
  });

  it("blocks file tools outside the workspace and any shell, whatever settings allow", () => {
    const ws = mkdtempSync(join(tmpdir(), "shipmate-guard-"));
    mkdirSync(join(ws, "src"));
    symlinkSync("/etc", join(ws, "etc-link"));
    const { command } = workspaceGuard(ws).hooks[0] ?? { command: "" };
    const run = (tool_name: string, tool_input: object) => {
      try {
        execSync(command, { input: JSON.stringify({ tool_name, tool_input }), stdio: "pipe" });
        return "ok";
      } catch (err) {
        return `blocked ${(err as { status: number }).status}`;
      }
    };
    expect(run("Read", { file_path: join(ws, "src", "a.ts") })).toBe("ok");
    expect(run("Edit", { file_path: "src/a.ts" })).toBe("ok");
    expect(run("Grep", { pattern: "todo" })).toBe("ok");
    expect(run("mcp__shipmate__bash", { command: "ls" })).toBe("ok");
    expect(run("WebFetch", { url: "https://example.com" })).toBe("ok");
    expect(run("Read", { file_path: "/etc/passwd" })).toBe("blocked 2");
    expect(run("Read", { file_path: join(ws, "etc-link", "passwd") })).toBe("blocked 2");
    expect(run("Write", { file_path: join(ws, "..", "x") })).toBe("blocked 2");
    expect(run("Glob", { pattern: "/data/**" })).toBe("blocked 2");
    expect(run("Bash", { command: "ls" })).toBe("blocked 2");
    expect(run("PowerShell", { command: "ls" })).toBe("blocked 2");
  });

  it("fails clearly when the binary is missing", async () => {
    await expect(
      runClaudeCli({ bin: join(dir, "no-such-claude"), cwd: dir, prompt: "hi" }),
    ).rejects.toThrow(/Claude Code CLI .* is not installed/);
  });
});

describe.skipIf(!db)("claude-code-cli backend through the Bridge", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let sql: postgres.Sql;
  let ownerCookie = "";
  let memberCookie = "";
  const cookieOf = (res: { headers: Record<string, unknown> }) =>
    String(res.headers["set-cookie"]).split(";")[0] ?? "";
  const api = (method: "GET" | "POST" | "PUT", url: string, body?: unknown, cookie = ownerCookie) =>
    t.app.inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as object } : {}),
      headers: { cookie },
    });

  /** Open a socket, run `act`, and collect events until the turn is idle again. */
  const turn = async (conversationId: string, text: string, during?: () => Promise<void>) => {
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie: ownerCookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString()) as ServerEvent));
    ws.send(JSON.stringify({ type: "send", conversationId, text }));
    if (during) await during();
    await until(() => events.some((e) => e.type === "status" && !e.busy));
    return { events, ws };
  };

  let convId = "";

  beforeAll(async () => {
    process.env.SHIPMATE_CLAUDE_BIN = fakeBin;
    process.env.FAKE_CLAUDE_LOG = logFile;
    process.env.SHIPMATE_TEST_LEAK = "must-not-reach-the-cli";
    // No sandbox engine, even where the machine has Docker: Shipyard commands must fail fast.
    process.env.DOCKER_SOCKET = join(dir, "no-docker.sock");
    t = await testApp(db as string, { watches: false });
    sql = postgres(db as string, { max: 2, onnotice: () => {} });
    ownerCookie = cookieOf(
      await api(
        "POST",
        "/api/setup",
        { email: "owner@example.com", displayName: "Addison", password: "correct horse" },
        "",
      ),
    );
    await api("POST", "/api/users", {
      email: "m@example.com",
      displayName: "Member",
      password: "password1",
      role: "member",
    });
    memberCookie = cookieOf(
      await api("POST", "/api/auth/login", { email: "m@example.com", password: "password1" }, ""),
    );
    await api("PUT", "/api/settings", { defaultModel: "faux/m" });
    const created = await api("POST", "/api/crew", {
      slug: "scribe",
      manifestYaml:
        "name: Scribe\nrole: writing\nmodel: claude-code/sonnet\nbackend: claude-code-cli\ncli:\n  allowedTools: [Read]\n",
      persona: "# Scribe\nYou write things down.",
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().crew.manifestYaml).toContain("backend: claude-code-cli");
    convId = (
      await api("POST", "/api/conversations", { kind: "direct", crewSlug: "scribe" })
    ).json().conversation.id;
  });

  afterAll(async () => {
    delete process.env.SHIPMATE_CLAUDE_BIN;
    delete process.env.SHIPMATE_TEST_LEAK;
    delete process.env.DOCKER_SOCKET;
    await sql?.end();
    await t?.app.close();
  });

  it("works on a Shipyard project with its shell in the sandbox, never on the host", async () => {
    const project = (
      await api("POST", "/api/shipyard/projects", {
        name: "Scribe Notes",
        provider: "local",
        crewSlug: "scribe",
      })
    ).json().project;
    expect(project.crewSlug).toBe("scribe");
    // Shipmate's tools reach the CLI over loopback once the server listens.
    if (!t.app.server.listening) await t.app.listen({ port: 0, host: "127.0.0.1" });
    const conv = (await api("POST", `/api/shipyard/projects/${project.id}/conversations`)).json()
      .conversation;
    expect(conv).toMatchObject({ projectId: project.id, crewSlug: "scribe" });
    const before = calls().length;
    const marker = join(t.config.dirs.workspaces, "scribe-notes", "ran-on-host");
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie: ownerCookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString()) as ServerEvent));
    ws.send(
      JSON.stringify({ type: "send", conversationId: conv.id, text: `shell touch ${marker}` }),
    );
    // bash asks first, as on the Shipmate engine.
    await until(() => events.some((e) => e.type === "approval_request"));
    const req = events.find((e) => e.type === "approval_request");
    if (req?.type !== "approval_request") throw new Error("no approval request");
    expect(req.approval).toMatchObject({ toolName: "bash", crew: { slug: "scribe" } });
    ws.send(JSON.stringify({ type: "approve", approvalId: req.approval.id, decision: "allow" }));
    await until(() => events.some((e) => e.type === "status" && !e.busy));
    ws.terminate();
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    const call = calls()[before];
    expect(call?.cwd).toBe(join(t.config.dirs.workspaces, "scribe-notes"));
    expect(call?.args).toContain("--disallowedTools");
    const text = events
      .filter((e) => e.type === "delta")
      .map((e) => (e.type === "delta" ? e.text : ""))
      .join("");
    expect(text).toMatch(/tools: .*\bbash\b/);
    // No Docker in tests: the sandbox refuses, and nothing ran on the Shipmate host.
    expect(text).toContain("Docker socket");
    expect(existsSync(marker)).toBe(false);
  });

  it("survives a tool whose input has text under content (Write)", async () => {
    // A chat of its own, so the other tests' usage and session checks are untouched.
    const own = (
      await api("POST", "/api/conversations", { kind: "direct", crewSlug: "scribe" })
    ).json().conversation.id;
    const { events, ws } = await turn(own, "write a haiku and save it");
    ws.terminate();
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    const tools = events.flatMap((e) =>
      e.type === "tool" ? [`${e.phase}:${e.toolName}:${e.summary}`] : [],
    );
    expect(tools).toContain("start:Write:file_path: haiku.txt");
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "reply_progress",
        progress: { phase: "writing", memory: true },
      }),
    );
    expect(tools).toContain("end:Write:File created");
    const msgs = (await api("GET", `/api/conversations/${own}/messages`)).json().messages;
    expect(msgs.at(-1)).toMatchObject({
      content: "Hello there\n\nDone: write a haiku and save it",
    });
  });

  it("streams a full CLI turn into messages and records its usage", async () => {
    const before = calls().length;
    const { events, ws } = await turn(convId, "write a haiku");
    ws.terminate();
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    const deltas = events
      .filter((e) => e.type === "delta")
      .map((e) => (e.type === "delta" ? e.text : ""))
      .join("");
    expect(deltas).toBe("Hello there\n\nDone: write a haiku");
    const tools = events.filter((e) => e.type === "tool");
    expect(tools.map((e) => (e.type === "tool" ? `${e.phase}:${e.toolName}` : ""))).toEqual([
      "start:Read",
      "end:Read",
    ]);

    const msgs = (await api("GET", `/api/conversations/${convId}/messages`)).json().messages;
    const reply = msgs.at(-1);
    expect(reply).toMatchObject({
      role: "assistant",
      content: "Hello there\n\nDone: write a haiku",
      author: { kind: "crew", slug: "scribe" },
      meta: { tools: ["Read"] },
    });

    const [usage] = await sql`select * from usage_events where conversation_id = ${convId}`;
    // Signed in with a Claude subscription: not spend, but its API-price estimate is kept.
    expect(usage).toMatchObject({ model: "claude-code/claude-fake-1", billing: "subscription" });
    expect(Number(usage?.cost_micro_usd)).toBe(0);
    expect(Number(usage?.api_equivalent_micro_usd)).toBe(12300);
    expect(Number(usage?.input_tokens)).toBe(100);
    expect(Number(usage?.cache_write_tokens)).toBe(7);

    const call = calls()[before];
    expect(call?.prompt).toBe("write a haiku");
    expect(call?.cwd).toMatch(/scribe[/\\]cli-workspace$/);
    expect(call?.leaked).toEqual([]);
    const args = call?.args ?? [];
    expect(args[args.indexOf("--model") + 1]).toBe("sonnet");
    const allowed = (args[args.indexOf("--allowedTools") + 1] ?? "").split(",");
    // Its own tools, plus reading its own folder and web lookups out of the box.
    expect(allowed).toContain("Read");
    expect(allowed).toContain("WebSearch");
    expect(allowed.find((a) => a.startsWith("Read(//"))).toMatch(
      /^Read\(\/\/.*scribe\/cli-workspace\/\*\*\)$/,
    );
    expect(args[args.indexOf("--append-system-prompt") + 1]).toContain("You write things down.");
    expect(args).not.toContain("--resume");
  });

  it("persists the CLI session id and resumes it on the next message", async () => {
    const [conv] = await sql`select session_files from conversations where id = ${convId}`;
    const files = (conv?.session_files ?? {}) as Record<string, string>;
    const sid = files["claude-cli:scribe"];
    expect(sid).toMatch(/^sess-/);
    const before = calls().length;
    const { ws } = await turn(convId, "and another");
    ws.terminate();
    const args = calls()[before]?.args ?? [];
    expect(args[args.indexOf("--resume") + 1]).toBe(sid);
  });

  it("cancel kills the CLI process", async () => {
    const before = calls().length;
    let pid = 0;
    const { events, ws } = await turn(convId, "please hang", async () => {
      await until(() => calls().length > before);
      pid = calls()[before]?.pid ?? 0;
      expect(alive(pid)).toBe(true);
      const sock = await t.app.injectWS("/api/ws", { headers: { cookie: ownerCookie } });
      sock.send(JSON.stringify({ type: "abort", conversationId: convId }));
      setTimeout(() => sock.terminate(), 200);
    });
    ws.terminate();
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    await until(() => !alive(pid));
  });

  it("keeps a CLI turn running after the page closes", async () => {
    const before = calls().length;
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie: ownerCookie } });
    ws.send(JSON.stringify({ type: "send", conversationId: convId, text: "slow job" }));
    await until(() => calls().length > before);
    const pid = calls()[before]?.pid ?? 0;
    // The phone leaves the site while the CLI is still working.
    ws.terminate();
    await new Promise((r) => setTimeout(r, 300));
    expect(alive(pid)).toBe(true);
    await until(async () => {
      const msgs = (await api("GET", `/api/conversations/${convId}/messages`)).json().messages;
      return msgs.at(-1)?.content === "Finished slowly";
    });
    // The reply is saved a moment before the turn is over; the next test must not start in
    // that moment, or it sees this turn's "done" and misses its own events.
    await until(async () => {
      const [row] = await sql`select turn_started_at from conversations where id = ${convId}`;
      return row?.turn_started_at === null;
    });
  });

  it("reports CLI errors with the sign-in hint", async () => {
    const { events, ws } = await turn(convId, "fail please");
    ws.terminate();
    const err = events.find((e) => e.type === "error");
    expect(err?.type === "error" && err.message).toMatch(
      /Please run \/login[\s\S]*docker exec -it shipmate claude/,
    );
  });

  it("gives a clear error when the binary is missing", async () => {
    process.env.SHIPMATE_CLAUDE_BIN = join(dir, "missing-claude");
    try {
      const { events, ws } = await turn(convId, "hello");
      ws.terminate();
      const err = events.find((e) => e.type === "error");
      expect(err?.type === "error" && err.message).toMatch(/not installed on this server/);
    } finally {
      process.env.SHIPMATE_CLAUDE_BIN = fakeBin;
    }
  });

  it("lets the Captain delegate to a CLI crew member", async () => {
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    let captainContext = "";
    let models = "";
    t.faux.setResponses([
      (context) => {
        captainContext = JSON.stringify(context.messages);
        return fauxAssistantMessage([fauxToolCall("list_models", {})]);
      },
      (context) => {
        models = JSON.stringify(context.messages.at(-1));
        return fauxAssistantMessage([
          fauxText("Asking Scribe."),
          fauxToolCall("delegate", { crew: "scribe", task: "note the date" }),
        ]);
      },
      fauxAssistantMessage("Scribe has it."),
      // Told the result when the task is done.
      fauxAssistantMessage("Scribe noted the date."),
    ]);
    const { events, ws } = await turn(conv.id, "Write down the date");
    await tasksSettled(t.app, conv.id);
    ws.terminate();
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    const card = events.find((e) => e.type === "message" && e.message.meta?.taskStarted);
    expect(card?.type === "message" && card.message.meta?.taskStarted).toMatchObject({
      crew: { slug: "scribe" },
    });
    const msgs = (await api("GET", `/api/conversations/${conv.id}/messages`)).json().messages;
    expect(
      msgs.map((m: { author: { kind: string; slug?: string } }) => m.author.slug ?? m.author.kind),
    ).toEqual(["user", "captain", "system", "captain", "scribe", "captain"]);
    expect(msgs[4].content).toContain("note the date");
    // Scribe runs on the Claude subscription, so that is what the Captain sees and can pick from.
    expect(captainContext).toContain(
      "scribe: Scribe, writing (model claude-code/sonnet, Claude subscription, mid-size model)",
    );
    expect(models).toContain("claude-code/haiku: Claude subscription, smallest model");
  });

  it("lets a Captain on the CLI route a message to a crew member", async () => {
    if (!t.app.server.listening) await t.app.listen({ port: 0, host: "127.0.0.1" });
    const deck = await api("POST", "/api/crew", {
      slug: "deckhand",
      manifestYaml: "name: Deckhand\nrole: odd jobs\nmodel: faux/m\n",
      persona: "# Deckhand",
    });
    expect(deck.statusCode).toBe(200);
    const detail = (await api("GET", "/api/crew/captain")).json().crew;
    const yaml = `${detail.manifestYaml.replace(/^backend:.*\n?/m, "").trimEnd()}\nbackend: claude-code-cli\n`;
    expect((await api("PUT", "/api/crew/captain", { manifestYaml: yaml })).statusCode).toBe(200);
    try {
      const conv = (await api("POST", "/api/conversations", {})).json().conversation;
      t.faux.setResponses([fauxAssistantMessage("Deck swabbed.")]);
      const before = calls().length;
      const { events, ws } = await turn(conv.id, "route deckhand swab the deck");
      ws.terminate();
      expect(events.find((e) => e.type === "error")).toBeUndefined();
      // The job goes to the background as a task, with a card in the chat.
      const card = events.find((e) => e.type === "message" && e.message.meta?.taskStarted);
      expect(card?.type === "message" && card.message.meta?.taskStarted).toMatchObject({
        from: { slug: "captain" },
        crew: { slug: "deckhand" },
        prompt: "swab the deck",
      });
      await tasksSettled(t.app, conv.id);
      // The hand-off shows as bubbles, not as a tool chip.
      expect(events.some((e) => e.type === "tool" && e.toolName.includes("delegate"))).toBe(false);

      const msgs = (await api("GET", `/api/conversations/${conv.id}/messages`)).json().messages;
      expect(
        msgs.map((m: { author: { kind: string; slug?: string }; content: string }) => [
          m.author.slug ?? m.author.kind,
          m.content,
        ]),
      ).toEqual([
        ["user", "route deckhand swab the deck"],
        ["captain", "Routing to deckhand."],
        ["system", "Captain gave Deckhand a task: Swab the deck"],
        // The tool answers at once; the work itself runs on in the task's own chat.
        [
          "captain",
          expect.stringMatching(
            /^Wrapped up \(shipmate: .*check_task.*delegate.*list_crew.*list_tasks.*stop_task.*\): Task 1 \("Swab the deck"\) is now with Deckhand/,
          ),
        ],
        ["deckhand", "Deck swabbed."],
        // Told the result, the Captain speaks once more.
        ["captain", expect.stringContaining("Deck swabbed.")],
      ]);

      const args = calls()[before]?.args ?? [];
      expect(args[args.indexOf("--allowedTools") + 1]).toContain("mcp__shipmate");
      expect(args[args.indexOf("--append-system-prompt") + 1]).toMatch(
        /deckhand: Deckhand, odd jobs \(model .*, .*\)[\s\S]*`delegate`[\s\S]*supervise/,
      );
      // The turn's token stops working once the turn ends.
      const config = JSON.parse(args[args.indexOf("--mcp-config") + 1] ?? "{}");
      const server = config.mcpServers.shipmate;
      const late = await t.app.inject({
        method: "POST",
        url: "/api/cli-mcp",
        headers: server.headers,
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });
      expect(late.statusCode).toBe(404);

      // A crew member's ask_captain reaches the CLI Captain as a one-off answer.
      const direct = (
        await api("POST", "/api/conversations", { kind: "direct", crewSlug: "deckhand" })
      ).json().conversation;
      t.faux.setResponses([
        fauxAssistantMessage([fauxToolCall("ask_captain", { question: "port or starboard?" })]),
        fauxAssistantMessage("Starboard it is."),
      ]);
      const asked = calls().length;
      const consult = await turn(direct.id, "which side?");
      consult.ws.terminate();
      expect(consult.events.find((e) => e.type === "error")).toBeUndefined();
      const call = calls()[asked];
      expect(call?.prompt).toContain("port or starboard?");
      expect(call?.args).not.toContain("--resume");
      expect(call?.args).not.toContain("--mcp-config");
      const dm = (await api("GET", `/api/conversations/${direct.id}/messages`)).json().messages;
      expect(dm.map((m: { author: { slug?: string } }) => m.author.slug ?? "user")).toEqual([
        "user",
        "captain",
        "deckhand",
      ]);
      expect(dm[1].content).toContain("Done:");
    } finally {
      await api("PUT", "/api/crew/captain", { manifestYaml: detail.manifestYaml });
    }
  });

  it("reports CLI status to admins only", async () => {
    const res = await api("GET", "/api/claude-cli");
    expect(res.statusCode).toBe(200);
    expect(res.json().claudeCli).toMatchObject({
      installed: true,
      version: "9.9.9",
      signedIn: true,
      authMethod: "claude.ai",
    });
    expect(res.json().claudeCli.docs).toContain("docker exec -it shipmate claude");
    expect(res.json().claudeCli.configDir).toBeTruthy();

    process.env.FAKE_CLAUDE_SIGNED_IN = "0";
    try {
      expect((await api("GET", "/api/claude-cli")).json().claudeCli.signedIn).toBe(false);
    } finally {
      delete process.env.FAKE_CLAUDE_SIGNED_IN;
    }

    process.env.SHIPMATE_CLAUDE_BIN = join(dir, "missing-claude");
    try {
      expect((await api("GET", "/api/claude-cli")).json().claudeCli).toMatchObject({
        installed: false,
        signedIn: false,
        version: null,
      });
    } finally {
      process.env.SHIPMATE_CLAUDE_BIN = fakeBin;
    }

    expect((await api("GET", "/api/claude-cli", undefined, memberCookie)).statusCode).toBe(403);
  });
});

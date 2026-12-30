import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import { browserClick, browserEvaluate, browserSnapshot } from "@shipmate/core";
import { describe, expect, it, vi } from "vitest";
import { MemoryStore } from "./memory.js";
import { CrewRegistry } from "./registry.js";
import { createCrewSession, MODEL_RETRY } from "./session.js";
import { type CaptainHost, captainTools, memoryTools } from "./tools.js";

const template = new URL("../../../templates/crew/captain", import.meta.url).pathname;
const user = { id: "u1", displayName: "Addison", role: "owner" as const };

async function setup() {
  const root = mkdtempSync(join(tmpdir(), "sess-"));
  const runtime = await ModelRuntime.create({
    authPath: join(root, "auth.json"),
    modelsPath: join(root, "models.json"),
    allowModelNetwork: false,
  });
  const faux = fauxProvider({ provider: "faux", models: [{ id: "m" }] });
  runtime.registerNativeProvider(faux.provider);
  const registry = new CrewRegistry(join(root, "crew"));
  const captain = registry.seedCaptain(template, { model: "faux/m" });
  return { root, runtime, faux, registry, captain };
}

// Exercise real OpenCode tool registration, nested tool calls and approval hooks without a browser download.
const browserServer = `
let longPage = false;
const tools = ["browser_snapshot", "browser_click", "browser_evaluate"].map(name => ({
  name, annotations: { readOnlyHint: name === "browser_snapshot" },
  inputSchema: { type: "object", properties: { target: { type: "string" }, element: { type: "string" }, function: {type: "string"} } }
}));
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const { id, method, params } = JSON.parse(line);
  const send = result => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
  if (method === "initialize") send({
    protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "browser", version: "1" }
  });
  if (method === "tools/list") send({ tools });
  if (method === "tools/call") {
    const ref = params.arguments.target;
    const answer = (text, isError = false) => send({ content: [{ type: "text", text }], isError });
    if (params.name === "browser_evaluate") {
      if (params.arguments.function.includes("getCamera()"))
        return answer("### Error\\nbrowserBackend.callTool: TypeError: window.__nexusDebug.getCamera is not a function", true);
      return answer("undefined");
    }
    if (params.name === "browser_snapshot") {
      const padding = longPage ? '- generic "Other controls"\\n'.repeat(300) : '';
      return answer('### Snapshot\\n' + padding + '- button "Compute Cluster upgrade" [ref=e9]\\n' + padding);
    }
    longPage = ref === "f1e4";
    if (ref === "e9") answer("Clicked once");
    else if (ref === "e8") answer("Click timed out", true);
    else answer("### Error\\nError: Ref " + ref + " not found in the current page snapshot. Try capturing new snapshot.", true);
  }
});`;

describe("browser recovery", () => {
  async function browserCalls(targets: (string | { function: string })[], denySnapshot = false) {
    const { root, runtime, faux, captain } = await setup();
    if (denySnapshot) captain.manifest.approval = { "never-for": [browserSnapshot] };
    const calls: string[] = [];
    faux.setResponses([
      ...targets.map((target) =>
        fauxAssistantMessage([
          typeof target === "string"
            ? fauxToolCall(browserClick, { target, element: "Compute Cluster upgrade button" })
            : fauxToolCall(browserEvaluate, target),
        ]),
      ),
      fauxAssistantMessage("Done"),
    ]);
    const s = await createCrewSession({
      crew: captain,
      agentDir: root,
      modelRuntime: runtime,
      inMemory: true,
      mcpServers: {
        browser: {
          command: process.execPath,
          args: ["-e", browserServer, "@playwright/mcp@latest"],
          exposure: "direct",
        },
      },
      approvals: () => ({
        request: async () => "allow",
        remember: async () => {},
        audit: ({ toolName, decision }) => calls.push(`${toolName}:${decision}`),
      }),
    });
    try {
      await s.prompt("Check the upgrade button.");
      const results = s.session.messages.filter((m) => m.role === "toolResult");
      return { calls, results };
    } finally {
      await s.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      s.dispose();
    }
  }

  it("includes a new view in the failure and lets the model explicitly choose the next target", async () => {
    const { calls, results } = await browserCalls(["e231", "e9"]);
    expect(calls).toEqual([
      `${browserClick}:auto`,
      `${browserSnapshot}:auto`,
      `${browserClick}:auto`,
    ]);
    expect(results.map((r) => r.isError)).toEqual([true, false]);
    expect(results[0]?.content[0]).toMatchObject({ text: expect.stringContaining("[ref=e9]") });
    expect(results[0]?.content[1]).toMatchObject({
      text: expect.stringContaining("Ref e231 not found"),
    });
  });

  it("honors a forbidden snapshot and never repeats a failed click", async () => {
    const { calls, results } = await browserCalls(["e231"], true);
    expect(calls).toEqual([`${browserClick}:auto`, `${browserSnapshot}:blocked`]);
    expect(results[0]?.isError).toBe(true);
    expect(results[0]?.content[0]).toMatchObject({
      text: expect.stringContaining("never allowed"),
    });
    expect(JSON.stringify(results)).not.toContain("[ref=e9]");
  });

  it("leaves timeouts alone and limits refreshes to two distinct missing refs per reply", async () => {
    const { calls, results } = await browserCalls(["e8", "e231", "e231", "f1e4", "e5"]);
    expect(calls.filter((c) => c.startsWith(browserClick))).toHaveLength(5);
    expect(calls.filter((c) => c.startsWith(browserSnapshot))).toHaveLength(2);
    expect(results.map((r) => r.content.length)).toEqual([1, 2, 1, 2, 1]);
    const preview = results[3]?.content[0];
    expect(preview).toMatchObject({ text: expect.stringContaining("Partial snapshot") });
    expect(preview).toMatchObject({ text: expect.stringContaining("[ref=e9]") });
    expect(results.every((r) => r.isError)).toBe(true);
  });

  it("warns about partial execution without retrying an evaluation or concealing its error", async () => {
    const { calls, results } = await browserCalls([
      { function: "() => { window.scrollBy(0, 10); return window.__nexusDebug.getCamera(); }" },
      { function: "() => typeof window.__nexusDebug?.getCamera" },
    ]);
    expect(calls).toEqual([`${browserEvaluate}:auto`, `${browserEvaluate}:auto`]);
    expect(results.map((r) => r.isError)).toEqual([true, false]);
    expect(results[0]?.content[0]).toMatchObject({
      text: expect.stringContaining("Do not replay"),
    });
    expect(results[0]?.content[1]).toMatchObject({
      text: expect.stringContaining("getCamera is not a function"),
    });
    expect(results[1]?.content).toEqual([{ type: "text", text: "undefined" }]);
  });
});

describe("shell search recovery", () => {
  it("keeps Bash errors intact and shows a working pattern without replaying any command", async () => {
    const { root, runtime, faux, captain } = await setup();
    writeFileSync(
      join(captain.dir, "vendor.js"),
      `export {a} from 'a';import {b} from"b";import('c');`,
    );
    const broken = String.raw`grep -oE 'from["'"' ]|import\(' vendor.js | head || true; tail -c 300 vendor.js`;
    const search = String.raw`grep -oE "from[[:space:]]*['\"]|import[(]" -- `;
    const commands = [
      broken,
      `${search}vendor.js`,
      "PATH=/nonexistent rg -n import vendor.js",
      "grep -F nonmatching vendor.js",
    ];
    const seen: unknown[] = [];
    faux.setResponses([
      ...commands.map((command) => fauxAssistantMessage([fauxToolCall("bash", { command })])),
      fauxAssistantMessage("Done"),
    ]);
    const s = await createCrewSession({
      crew: captain,
      agentDir: root,
      modelRuntime: runtime,
      inMemory: true,
      approvals: () => ({
        request: async () => "allow",
        remember: async () => {},
        audit: ({ input }) => seen.push(input.command),
      }),
    });
    try {
      await s.prompt("Inspect import statements.");
      const results = s.session.messages.filter((m) => m.role === "toolResult");
      expect(seen).toEqual(commands);
      expect(results.map((r) => r.isError)).toEqual([true, false, true, true]);
      expect(results[0]?.content).toMatchObject([
        { text: expect.stringContaining(`${search}FILE`) },
        { text: expect.stringMatching(/unexpected EOF[\s\S]*exited with code 2/) },
      ]);
      expect(results[1]?.content).toMatchObject([
        { text: expect.stringContaining("from '\nfrom\"\nimport(") },
      ]);
      expect(results[2]?.content).toMatchObject([
        { text: expect.stringContaining("grep -rnE") },
        { text: expect.stringMatching(/rg:[\s\S]*exited with code 127/) },
      ]);
      expect(results[3]?.content).toMatchObject([
        { text: expect.stringContaining("exited with code 1") },
      ]);
    } finally {
      s.dispose();
    }
  });
});

describe("createCrewSession", () => {
  it("runs Shipmate tools and streams the reply", async () => {
    const { root, runtime, faux, captain } = await setup();
    const memory = new MemoryStore(captain.dir);
    const delegated: string[] = [];
    const host: CaptainHost = {
      listCrew: async () => [],
      listModels: async () => "",
      recruit: async () => {
        throw new Error("unused");
      },
      edit: async () => {
        throw new Error("unused");
      },
      retire: async () => {},
      approve: async () => {
        throw new Error("unused");
      },
      delegate: async (spec) => {
        delegated.push(`${spec.crew}:${spec.task}`);
        return { kind: "reply", text: "Tuesday: pasta." };
      },
      listTasks: async () => "",
      checkTask: async () => "",
      stopTask: async () => "",
      createWatch: async () => ({ id: "w", name: "w" }),
      equip: async () => "",
      installMcp: async () => "ok",
      listMcpCatalog: async () => "",
      crewSettings: async () => "",
      listPeople: async () => "",
      updatePerson: async () => "",
      updateHousehold: async () => "",
    };
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("remember", { name: "diet", description: "veggie", body: "No meat." }),
        fauxToolCall("delegate", { crew: "galley", task: "plan dinner" }),
      ]),
      fauxAssistantMessage("Galley has it covered."),
    ]);
    const s = await createCrewSession({
      crew: captain,
      agentDir: root,
      modelRuntime: runtime,
      inMemory: true,
      customTools: [...memoryTools(memory, user), ...captainTools(host, user)],
      appendSystemPrompt: [memory.contextFor(user.id)],
    });
    let streamed = "";
    const tools: string[] = [];
    s.subscribe((e) => {
      if (e.type === "message_update" && e.assistantMessageEvent.type === "text_delta") {
        streamed += e.assistantMessageEvent.delta;
      }
      if (e.type === "tool_execution_end") tools.push(`${e.toolName}:${e.isError ? "err" : "ok"}`);
    });
    await s.prompt("I'm vegetarian, plan dinner");
    s.dispose();
    expect(streamed).toBe("Galley has it covered.");
    expect(tools).toEqual(["remember:ok", "delegate:ok"]);
    expect(delegated).toEqual(["galley:plan dinner"]);
    expect(memory.list("user", "u1")[0]?.name).toBe("diet");
  });

  it("asks before the shell, audits calls and keeps files inside the crew folder", async () => {
    const { root, runtime, faux, captain } = await setup();
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("bash", { command: "cat /etc/passwd" }),
        fauxToolCall("read", { path: "/etc/hostname" }),
        fauxToolCall("read", { path: "CREW.md" }),
      ]),
      fauxAssistantMessage("ok"),
    ]);
    const asked: string[] = [];
    const audit: string[] = [];
    const s = await createCrewSession({
      crew: captain,
      agentDir: root,
      modelRuntime: runtime,
      inMemory: true,
      approvals: () => ({
        request: async (call) => {
          asked.push(call.toolName);
          return "deny";
        },
        audit: (call) => audit.push(`${call.toolName}:${call.decision}`),
        remember: async () => {},
      }),
    });
    const results: string[] = [];
    s.subscribe((e) => {
      if (e.type === "tool_execution_end")
        results.push(`${e.toolName}:${e.isError ? "err" : "ok"}`);
    });
    await s.prompt("try things");
    s.dispose();
    expect(results).toEqual(["bash:err", "read:err", "read:ok"]);
    expect(asked).toEqual(["bash"]);
    // The guard blocks the outside read before the approval gate sees it.
    expect(audit).toEqual(["bash:denied", "read:auto"]);
  });

  it("resumes a legacy transcript without invoking either Pi loop entry point", async () => {
    const { root, runtime, faux, captain } = await setup();
    const old = SessionManager.create(captain.dir, join(captain.dir, "sessions"));
    old.appendModelChange("faux", "m");
    old.appendMessage({ role: "user", content: "remember 42", timestamp: Date.now() });
    old.appendMessage(fauxAssistantMessage("remembered"));
    const sessionFile = old.getSessionFile();
    if (!sessionFile) throw new Error("missing test session");
    const prompt = vi.spyOn(Agent.prototype, "prompt");
    const resume = vi.spyOn(Agent.prototype, "continue");
    const session = await createCrewSession({
      crew: captain,
      agentDir: root,
      modelRuntime: runtime,
      sessionFile,
    });
    try {
      let context = "";
      faux.setResponses([
        (request) => {
          context = JSON.stringify(request.messages);
          return fauxAssistantMessage("42");
        },
      ]);
      await session.prompt("What number?");
      expect(context).toContain("remember 42");
      expect(context).toContain("remembered");
      expect(context).toContain("OpenCode");
      expect(prompt).not.toHaveBeenCalled();
      expect(resume).not.toHaveBeenCalled();
      expect(session.sessionFile).toBe(sessionFile);
    } finally {
      session.dispose();
      prompt.mockRestore();
      resume.mockRestore();
    }
  });

  it("delivers steering during a text-only response before closing the OpenCode run", async () => {
    const { root, runtime, faux, captain } = await setup();
    const s = await createCrewSession({
      crew: captain,
      agentDir: root,
      modelRuntime: runtime,
      inMemory: true,
    });
    const order: string[] = [];
    let second = "";
    s.subscribe((event) => {
      if (event.type === "agent_end") order.push("ended");
    });
    faux.setResponses([
      async () => {
        await s.session.steer("Use Denver instead.");
        return fauxAssistantMessage("Seattle");
      },
      (context) => {
        order.push("corrected");
        second = JSON.stringify(context.messages.filter((m) => m.role === "user"));
        return fauxAssistantMessage("Denver");
      },
    ]);
    try {
      await s.prompt("Which city?");
      expect(second.split("Use Denver instead.")).toHaveLength(2);
      expect(order).toEqual(["corrected", "ended"]);
      expect(s.session.getSteeringMessages()).toEqual([]);
    } finally {
      s.dispose();
    }
  });

  it("persists to a session file and reopens it", async () => {
    const { root, runtime, faux, captain } = await setup();
    faux.setResponses([fauxAssistantMessage("first"), fauxAssistantMessage("second")]);
    const a = await createCrewSession({ crew: captain, agentDir: root, modelRuntime: runtime });
    await a.prompt("one");
    const file = a.sessionFile;
    a.dispose();
    expect(file).toBeTruthy();
    const b = await createCrewSession({
      crew: captain,
      agentDir: root,
      modelRuntime: runtime,
      sessionFile: file as string,
    });
    expect(b.session.messages.filter((m) => m.role === "user")).toHaveLength(1);
    await b.prompt("two");
    expect(b.session.messages.filter((m) => m.role === "user")).toHaveLength(2);
    b.dispose();
  });

  it("runs the shell through the workspace's operations and confines files to it", async () => {
    const { root, runtime, faux, captain } = await setup();
    const dir = mkdtempSync(join(tmpdir(), "ws-"));
    const ran: Array<{ command: string; cwd: string }> = [];
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("bash", { command: "echo sandboxed" }),
        fauxToolCall("write", { path: join(captain.dir, "x.txt"), content: "no" }),
        fauxToolCall("write", { path: "notes.txt", content: "yes" }),
      ]),
      fauxAssistantMessage("Done."),
    ]);
    const s = await createCrewSession({
      crew: captain,
      agentDir: root,
      modelRuntime: runtime,
      inMemory: true,
      workspace: {
        dir,
        bash: {
          exec: async (command, cwd, { onData }) => {
            ran.push({ command, cwd });
            onData(Buffer.from("sandboxed\n"));
            return { exitCode: 0 };
          },
        },
      },
    });
    const results: Array<{ name: string; error: boolean }> = [];
    s.subscribe((e) => {
      if (e.type === "tool_execution_end") results.push({ name: e.toolName, error: e.isError });
    });
    await s.prompt("go");
    s.dispose();
    expect(ran).toEqual([{ command: "echo sandboxed", cwd: dir }]);
    expect(results).toHaveLength(3);
    expect(results).toEqual(
      expect.arrayContaining([
        { name: "bash", error: false },
        { name: "write", error: true },
        { name: "write", error: false },
      ]),
    );
    expect(existsSync(join(dir, "notes.txt"))).toBe(true);
  });

  it("retries a provider outage (Cloudflare 520) and still answers", async () => {
    const { root, runtime, faux, captain } = await setup();
    faux.setResponses([
      fauxAssistantMessage([], {
        stopReason: "error",
        errorMessage: 'OpenAI API error (520): 520 {"title":"Error 520","retryable":true}',
      }),
      fauxAssistantMessage("Back online."),
    ]);
    const s = await createCrewSession({
      crew: captain,
      agentDir: root,
      modelRuntime: runtime,
      inMemory: true,
    });
    const retries: Array<{ attempt: number; maxAttempts: number }> = [];
    s.subscribe((e) => {
      if (e.type === "auto_retry_start") {
        retries.push({ attempt: e.attempt, maxAttempts: e.maxAttempts });
      }
    });
    await s.prompt("hello");
    const last = s.session.messages.at(-1);
    s.dispose();
    expect(retries).toEqual([{ attempt: 1, maxAttempts: MODEL_RETRY.maxRetries }]);
    expect(last?.role === "assistant" && last.stopReason).toBe("stop");
  }, 10_000);
});

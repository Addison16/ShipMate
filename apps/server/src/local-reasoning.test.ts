import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Api,
  fauxText,
  fauxThinking,
  fauxToolCall,
  fauxAssistantMessage as reply,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { usageEvents, users } from "@shipmate/db";
import { ProviderBinder } from "@shipmate/providers";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { UserRow } from "./auth.js";
import { effortFor, LocalTurn, parseVerdict, TurnEvidence } from "./local-reasoning.js";
import { LocalTools } from "./local-tools.js";
import { TEST_DATABASE_URL, testApp, tinyPdf } from "./testing.js";

const plan = JSON.stringify({
  steps: [
    { task: "Identify the controller revision", check: "Match the nameplate" },
    { task: "Read the applicable table", check: "Compare the units" },
  ],
});

describe("local effort", () => {
  it("sends usable plan and review limits through the real compatible adapter on a 4K server", async () => {
    const dir = mkdtempSync(join(tmpdir(), "shipmate-planner-"));
    try {
      const runtime = await ModelRuntime.create({
        authPath: join(dir, "auth.json"),
        modelsPath: join(dir, "models.json"),
        allowModelNetwork: false,
      });
      await new ProviderBinder(runtime).sync([
        {
          id: "local",
          label: "Local",
          kind: "openai-compatible",
          enabled: true,
          apiKey: null,
          baseUrl: "http://localhost:8000/v1",
          models: ["small"],
          contextWindow: 4096,
        },
      ]);
      const model = runtime.getModel("local", "small");
      if (!model) throw new Error("missing model");
      const limits: number[] = [];
      const fetch: typeof globalThis.fetch = async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        limits.push(body.max_tokens ?? body.max_completion_tokens);
        const content = limits.length === 1 ? plan : "YES";
        const chunk = {
          choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: "stop" }],
        };
        return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
          headers: { "content-type": "text/event-stream" },
        });
      };
      const turn = new LocalTurn("Check the manual", "review", {
        model,
        signal: new AbortController().signal,
        reviewer: async () => model,
        record: vi.fn(),
        progress: vi.fn(),
        checkCap: async () => {},
        runtime: {
          complete: (m, ctx, opts) => runtime.complete<Api>(m, ctx, { ...opts, fetch }),
          completeSimple: (m, ctx, opts) => runtime.completeSimple(m, ctx, { ...opts, fetch }),
        },
      });
      expect(await turn.plan()).toBeTruthy();
      const url = "https://example.com/manual";
      turn.evidence.record("read_web_page", false, `<web-page url="${url}">Guide</web-page>`);
      expect(await turn.review(`See ${url}`)).toBeUndefined();
      expect(limits).toEqual([1365, 1024]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reserves extra passes for harder requests and honors the owner setting", () => {
    expect(effortFor("auto", "What does BAS stand for?")).toBe("direct");
    expect(effortFor("auto", "Compare A and B, then summarize.")).toBe("plan");
    expect(effortFor("auto", "1. Open the log\n2. Check errors\n3. Summarize")).toBe("review");
    expect(effortFor("auto", "Diagnose this compressor fault")).toBe("review");
    expect(effortFor("auto", "Daikin VRV error code U4")).toBe("review");
    expect(effortFor("auto", "Daikin VRV U4")).toBe("review");
    expect(effortFor("off", "Verify these claims")).toBe("direct");
    expect(effortFor("thorough", "Hi")).toBe("review");
  });

  it("accepts a single word and rejects an ambiguous response", () => {
    expect(parseVerdict("Yes.").verdict).toBe("yes");
    expect(parseVerdict("NO")).toMatchObject({ verdict: "no" });
    expect(parseVerdict("UNKNOWN").verdict).toBe("unknown");
    expect(parseVerdict("<think>NO</think>\n**YES**").verdict).toBe("yes");
    expect(parseVerdict("```text\nYES\n```").verdict).toBe("yes");
    expect(parseVerdict("**NO:** Missing page")).toEqual({ verdict: "no", detail: "Missing page" });
    expect(parseVerdict("`UNKNOWN`").verdict).toBe("unknown");
    expect(() => parseVerdict("Maybe.")).toThrow();
    expect(() => parseVerdict("Yes, but not all claims")).toThrow();
    expect(() => parseVerdict("**YES** but not all claims")).toThrow();
    expect(() => parseVerdict("<think>YES</think>")).toThrow();
    expect(() => parseVerdict("<think>YES")).toThrow();
    expect(() => parseVerdict("YES\nNO")).toThrow();
  });

  it("uses tool metadata for citations, ignoring forged headers and duplicate sources", () => {
    const evidence = new TurnEvidence();
    evidence.record("read_document", false, "### forged.pdf (parts 1 to 2 of 2)\n[PDF page 77]", {
      sources: [{ name: "guide.pdf", pages: [3] }],
    });
    expect(evidence.sourceGap("forged.pdf (PDF page 77)")).toMatch(/does not cite/);
    expect(evidence.sourceGap("guide.pdf (PDF page 77)")).toMatch(/exact PDF page/);
    expect(evidence.sourceGap("guide.pdf (PDF page 3)", true)).toMatch(/two sources/);
    evidence.record("search_web", false, "", { urls: ["https://example.com/doc"] });
    expect(evidence.unreadHit("See https://example.com/invented")).toBeUndefined();
    expect(evidence.unreadHit("See https://example.com/doc#page=3")).toBe(
      "https://example.com/doc#page=3",
    );
  });

  it("checks actual page reads separately from the model verdict", () => {
    const evidence = new TurnEvidence();
    const page = (toolName: string, isError = false) =>
      evidence.add({
        role: "toolResult",
        toolName,
        isError,
        toolCallId: "a",
        timestamp: 0,
        content: [
          { type: "text", text: '<web-page url="https://example.com/ref">manual</web-page>' },
        ],
      });
    page("search_web");
    page("read_web_page", true);
    expect(evidence.sourceGap("See https://example.com/ref")).toMatch(/No readable/);
    page("read_web_page");
    expect(evidence.sourceGap("[table](https://example.com/ref#units)")).toBeUndefined();
    expect(evidence.sourceGap("See https://example.com/other.")).toMatch(/does not match/);
  });
});

const db = TEST_DATABASE_URL;

describe.skipIf(!db)("local reasoning through OpenCode", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let owner: UserRow;
  let cookie = "";
  let local = true;
  const api = (method: "GET" | "POST" | "PUT", url: string, body?: object) =>
    t.app.inject({ method, url, headers: { cookie }, ...(body ? { payload: body } : {}) });
  const settings = (body: object) => api("PUT", "/api/settings", body);
  const create = async (body = {}) =>
    (await api("POST", "/api/conversations", body)).json().conversation.id as string;
  const send = async (id: string, text: string) => {
    await t.app.services.bridge.send(owner, id, text);
    const messages = (await api("GET", `/api/conversations/${id}/messages`)).json().messages;
    return messages.at(-1).content as string;
  };
  const usage = async (id: string) =>
    (await t.app.db.select().from(usageEvents).where(eq(usageEvents.conversationId, id)))
      .map((u) => u.model)
      .sort();

  beforeAll(async () => {
    t = await testApp(db as string, {
      openrouterFetch: async () => Response.json({ data: {} }),
      web: {
        fetch: async () => new Response(""),
        lookup: async () => ["93.184.216.34"],
        fetchPage: async () =>
          new Response(new Uint8Array(tinyPdf("Cover", "", "QX17 service table")), {
            headers: { "content-type": "application/pdf" },
          }),
      },
    });
    const res = await api("POST", "/api/setup", {
      email: "o@example.com",
      displayName: "Owner",
      password: "correct horse",
    });
    cookie = String(res.headers["set-cookie"]).split(";")[0] ?? "";
    const [user] = await t.app.db.select().from(users);
    if (!user) throw new Error("missing owner");
    owner = user;
    await settings({ defaultModel: "faux/m" });
    vi.spyOn(t.app.services.providers, "isSelfHosted").mockImplementation(
      (p) => local && p === "faux",
    );
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await t?.app.close();
  });

  it("plans a short game, fixes a broken draft locally and rechecks before streaming or saving", async () => {
    const id = await create();
    let streamed = "";
    const phases: string[] = [];
    const stop = t.app.services.bridge.connect(owner.id, (event) => {
      if (event.type === "delta" && event.conversationId === id) streamed += event.text;
      if (event.type === "tool" && event.phase === "end" && event.conversationId === id)
        phases.push(event.toolName);
    });
    const good = [
      "```html",
      '<!doctype html><title>Tap</title><button onclick="this.innerText=1">Play</button><script>let points=0</script>',
      "```",
    ].join("\n");
    const bad = good.replace("points=0", "points=;");
    const calls: string[] = [];
    t.faux.setResponses([
      (ctx) => {
        calls.push(JSON.stringify(ctx));
        return reply("malformed plan");
      },
      (ctx) => {
        calls.push(JSON.stringify(ctx));
        return reply(bad);
      },
      (ctx) => {
        calls.push(JSON.stringify(ctx));
        return reply(good);
      },
      (ctx) => {
        calls.push(JSON.stringify(ctx));
        return reply("YES");
      },
    ]);
    try {
      expect(await send(id, "Make me a game")).toBe(good);
      expect(streamed).toBe(good);
      expect(calls[0]).toContain("playable loop");
      for (const input of calls) expect(input).toContain("Trace one legal move");
      expect(calls[1]).toContain("Map the main interaction");
      expect(calls[1]).toContain('"name":"publish_app"');
      expect(calls[2]).toContain("JavaScript syntax error");
      expect(calls[2]).not.toContain("toolsAdded");
      expect(calls[3]).toContain("points=0");
      expect(calls[3]).not.toContain("points=;");
      expect(phases).toEqual([
        "app_research",
        "app_notes",
        "local_plan",
        "app_check",
        "app_repair",
        "app_check",
        "answer_review",
      ]);
      expect(await usage(id)).toHaveLength(4);
      const saved = (await api("GET", `/api/conversations/${id}/messages`)).json().messages.at(-1);
      expect(saved.meta.tools).toMatchObject([
        { toolName: "app_research" },
        { toolName: "app_notes", summary: expect.stringContaining("no usable page") },
        { toolName: "local_plan" },
        { toolName: "app_check", isError: true },
        { toolName: "app_repair", isError: false },
        { toolName: "app_check", isError: false },
        { toolName: "answer_review", isError: false },
      ]);
      expect(JSON.stringify(saved)).not.toContain("points=;");
    } finally {
      stop();
    }
  });

  it("defaults to Standard, persists owner choices and rejects unknown lookup modes", async () => {
    const mode = async () => (await api("GET", "/api/settings")).json().localLookupMode;
    expect(await mode()).toBe("standard");
    try {
      for (const localLookupMode of ["standard", "developer", "unlimited", "extended"]) {
        expect((await settings({ localLookupMode })).json().localLookupMode).toBe(localLookupMode);
        await settings({ localReasoning: "auto" });
        expect(await mode()).toBe(localLookupMode);
      }
      expect((await settings({ localLookupMode: "invalid" })).statusCode).toBe(400);
      expect(await mode()).toBe("extended");
      await t.app.services.settings.setJson("localLookupMode", "invalid");
      expect(await mode()).toBe("standard");
    } finally {
      await settings({ localLookupMode: "standard" });
    }
  });

  it("reports an unrecovered context refusal even after a progress message and tool expansion", async () => {
    const id = await create();
    t.faux.setResponses([
      reply([fauxText("I’ll check the files."), fauxToolCall("expand_tools", {})]),
      reply([], {
        stopReason: "error",
        errorMessage:
          "request exceeds the context window: Send a smaller max_tokens (at most 8192 here)",
      }),
    ]);
    expect(await send(id, "Read the file.")).toContain("server rejected the reply length");
    expect(t.app.services.bridge.isBusy(id)).toBe(false);
  });

  it("ends a loop of identical successful OpenCode calls in Unlimited and resets on the next reply", async () => {
    const id = await create();
    const prompts: string[] = [];
    const visible: string[][] = [];
    try {
      await settings({ localLookupMode: "unlimited" });
      const capture = ({ messages }: TranscriptContext) => {
        prompts.push(JSON.stringify(messages.findLast((m) => m.role === "user")));
        visible.push(
          messages.flatMap((m) =>
            m.role === "system" ? (m.toolsAdded?.map((t) => t.name) ?? []) : [],
          ),
        );
        return reply("The Captain is on the crew.");
      };
      t.faux.setResponses([
        ...Array.from({ length: 7 }, () => reply(fauxToolCall("list_crew", {}))),
        capture,
        reply("YES"),
        capture,
      ]);
      await send(id, "List the crew.");
      await send(id, "Who is on the crew?");
      expect(prompts[0]).toContain("Repeated calls made no progress");
      expect(visible[0]).not.toContain("list_crew");
      expect(prompts[1]).not.toContain("no progress");
      expect(visible[1]).toContain("list_crew");
    } finally {
      await settings({ localLookupMode: "standard" });
    }
  });

  it("applies Standard through OpenCode and verifies both files edited after 32 lookups", async () => {
    const id = await create();
    const dir = t.app.services.crew.folder("captain").dir;
    const source = "camera.js";
    const page = "preview.html";
    writeFileSync(join(dir, source), `${"resize();\n".repeat(31)}createRoom();`);
    writeFileSync(join(dir, page), '<script src="camera.js?v=6"></script>');
    const edit = (path: string, oldText: string, newText: string) =>
      fauxToolCall("edit", { path, edits: [{ oldText, newText }] });
    const reads = Array.from({ length: 32 }, (_, i) =>
      fauxToolCall("read", { path: source, offset: i + 1, limit: 1 }),
    );
    let request = "";
    let verification = "";
    t.faux.setResponses([
      reply(reads),
      (ctx) => {
        request = JSON.stringify(ctx);
        return reply([
          edit(source, "createRoom();", "createRoom(); resize();"),
          edit(page, "v=6", "v=7"),
        ]);
      },
      reply(fauxToolCall("read", { path: page })),
      (ctx) => {
        verification = JSON.stringify(ctx.messages.at(-1));
        return reply("Updated both files.");
      },
      reply("YES"),
    ]);
    expect(await send(id, "Edit the JavaScript file and its asset version.")).toBe(
      "Updated both files.",
    );
    expect(request).toContain("8 finishing calls left");
    expect(request).toContain('"name":"edit"');
    expect(verification).toContain("camera.js?v=7");
    expect(readFileSync(join(dir, source), "utf8")).toContain("createRoom(); resize();");
    expect(readFileSync(join(dir, page), "utf8")).toContain("camera.js?v=7");
  });

  it("meters each local app agent and gives only the lead agent tools and publication rights", async () => {
    const yaml = (await api("GET", "/api/crew/captain")).json().crew.manifestYaml as string;
    const edit = (helpers: boolean) =>
      api("PUT", "/api/crew/captain", {
        // Full access grants helper permission regardless of the individual toggle.
        manifestYaml: [
          yaml.replace(/^(helpers|fullAccess):.*$/gm, ""),
          "fullAccess: false",
          `helpers: ${helpers}`,
        ].join("\n"),
      });
    const limit = vi.spyOn(t.app.services.providers, "appAgentLimit").mockReturnValue(1);
    const base = [
      "```html",
      "<html><title>Tap</title><button>Tap</button><script>let n=0</script></html>",
      "```",
    ].join("\n");
    const integrated = base.replace("Tap</button>", "Play</button>");
    const inputs: string[] = [];
    const capture = (output: string) => (ctx: unknown) => {
      inputs.push(JSON.stringify(ctx));
      return reply(output);
    };
    try {
      expect((await edit(true)).statusCode).toBe(200);
      const id = await create();
      t.faux.setResponses([
        reply("malformed plan"),
        capture(`${base}\n<features>["score counter","reset button"]</features>`),
        capture("scoreDraft: n++"),
        capture("resetDraft: n=0"),
        capture(integrated),
      ]);
      expect(await send(id, "Make an offline game")).toBe(integrated);
      expect(inputs[0]).toContain("base app agent");
      expect(inputs[0]).toContain("Trace one legal move");
      expect(inputs[1]).toContain("score counter");
      expect(inputs[2]).toContain("scoreDraft");
      expect(inputs[3]).toContain("resetDraft");
      expect(inputs[3]).toContain("publish_app");
      for (const input of inputs.slice(0, 3)) expect(input).not.toContain("toolsAdded");
      expect(await usage(id)).toEqual(Array(5).fill("faux/m"));
      const saved = (await api("GET", `/api/conversations/${id}/messages`)).json().messages.at(-1);
      expect(saved.meta.tools.map((t: { toolName: string }) => t.toolName)).toEqual([
        "app_research",
        "app_notes",
        "local_plan",
        "app_base",
        "app_feature",
        "app_feature",
        "app_team",
        "app_check",
      ]);
      expect(JSON.stringify(saved)).not.toMatch(/scoreDraft|resetDraft/);
      const solo = await create();
      t.faux.setResponses([reply("malformed plan"), reply(integrated)]);
      expect(await send(solo, "Make an offline game. Work alone.")).toBe(integrated);
      expect(await usage(solo)).toHaveLength(2);
      expect((await edit(false)).statusCode).toBe(200);
      const disabled = await create();
      t.faux.setResponses([reply("malformed plan"), reply(integrated)]);
      expect(await send(disabled, "Make an offline game")).toBe(integrated);
      expect(await usage(disabled)).toHaveLength(2);
    } finally {
      limit.mockRestore();
      await api("PUT", "/api/crew/captain", { manifestYaml: yaml });
    }
  });

  it("checks an inline app with reasoning off without calling a second model", async () => {
    await settings({ localReasoning: "off" });
    const id = await create();
    const bad = ["```html", '<html><script src="missing.js"></script></html>', "```"].join("\n");
    t.faux.setResponses([reply(bad)]);
    try {
      expect(await send(id, "Create an app")).toBe(bad);
      expect(await usage(id)).toHaveLength(1);
      const saved = (await api("GET", `/api/conversations/${id}/messages`)).json().messages.at(-1);
      expect(saved.meta.tools).toMatchObject([
        { toolName: "app_research" },
        { toolName: "app_notes" },
        { toolName: "app_check", isError: true, summary: expect.stringContaining("missing.js") },
      ]);
    } finally {
      await settings({ localReasoning: "auto" });
    }
  });

  it("uses one model in sequence and keeps the plan, transcript and tools out of the critique", async () => {
    expect((await api("GET", "/api/settings")).json()).toMatchObject({
      localReasoning: "auto",
      localReviewer: "",
    });
    await t.app.services.documents.add(owner, {
      name: "Table.txt",
      type: "text/plain",
      data: Buffer.from("Revision R lists 5 volts."),
      shared: false,
    });
    const id = await create();
    let streamed = "";
    const phases: string[] = [];
    const stop = t.app.services.bridge.connect(owner.id, (event) => {
      if (event.type === "delta" && event.conversationId === id) streamed += event.text;
      if (event.type === "reply_progress" && event.conversationId === id) {
        phases.push(event.progress.phase);
        expect(JSON.stringify(event.progress)).not.toMatch(
          /controller revision|Hidden calculation|50 volts|Revision R/,
        );
      }
    });
    let planner = "",
      main = "",
      reviewer = "",
      next = "";
    t.faux.setResponses([
      reply("Earlier unrelated detail"),
      (ctx) => {
        planner = JSON.stringify(ctx);
        return reply(plan);
      },
      (ctx) => {
        main = JSON.stringify(ctx);
        return reply(fauxToolCall("read_document", { document: "Table.txt" }));
      },
      reply([fauxThinking("Hidden calculation"), { type: "text", text: "It says 50 volts." }]),
      (ctx) => {
        reviewer = JSON.stringify(ctx);
        return reply("NO. Table.txt lists 5 volts, not 50.");
      },
      (ctx) => {
        expect(JSON.stringify(ctx)).toContain("Revision R lists 5 volts.");
        expect(JSON.stringify(ctx)).not.toMatch(/toolsAdded|Hidden calculation|Earlier unrelated/);
        return reply("Table.txt lists 5 volts (part 1).");
      },
      (ctx) => {
        expect(JSON.stringify(ctx)).not.toContain("50 volts");
        return reply("YES");
      },
      (ctx) => {
        next = JSON.stringify(ctx);
        return reply("Done.");
      },
    ]);
    await send(id, "Hello");
    const answer = await send(id, "Check the manual for the voltage.");
    expect(planner).not.toMatch(/Earlier unrelated|toolsAdded/);
    expect(main).toContain("Identify the controller revision");
    expect(main).toContain("Earlier unrelated detail");
    expect(reviewer).toContain("Revision R lists 5 volts.");
    expect(reviewer).toContain("It says 50 volts.");
    expect(reviewer).not.toMatch(
      /toolsAdded|Earlier unrelated|controller revision|Hidden calculation/,
    );
    stop();
    expect(answer).toBe("Table.txt lists 5 volts (part 1).");
    expect(streamed).toContain(answer);
    expect(streamed).not.toContain("50 volts");
    expect(phases).toEqual(
      expect.arrayContaining(["memory", "documents", "drafting", "reviewing"]),
    );
    expect(answer).not.toContain("No readable");
    expect(await send(id, "Thanks")).toBe("Done.");
    expect(next).not.toContain("Identify the controller revision");
    expect(next).toContain("Table.txt lists 5 volts");
    expect(next).not.toContain("50 volts");
    expect(await usage(id)).toEqual(Array(8).fill("faux/m"));
  });

  it("replaces a broken single function before streaming and records each call once", async () => {
    const id = await create();
    const request = [
      "Complete this Python function.",
      "```python",
      "def total(numbers):",
      '    """Add the numbers."""',
      "```",
    ].join("\n");
    const bad = "def total(numbers): return sum(";
    const good = "def total(numbers): return sum(numbers)";
    let streamed = "";
    const stop = t.app.services.bridge.connect(owner.id, (event) => {
      if (event.type === "delta" && event.conversationId === id) streamed += event.text;
    });
    t.faux.setResponses([
      reply(bad),
      (ctx) => {
        expect(JSON.stringify(ctx)).toContain("Python syntax error");
        return reply(good);
      },
      reply("YES"),
    ]);
    try {
      expect(await send(id, request)).toBe(good);
      expect(streamed).toBe(good);
      expect(await usage(id)).toHaveLength(3);
      const messages = (await api("GET", `/api/conversations/${id}/messages`)).json().messages;
      expect(messages.map((m: { content: string }) => m.content)).toEqual([request, good]);
      expect(messages.at(-1).meta.tools.map((m: { toolName: string }) => m.toolName)).toEqual([
        "answer_correction",
        "answer_review",
      ]);
    } finally {
      stop();
    }
  });

  it("explains a malformed plan live and after reload without saving private output", async () => {
    const id = await create();
    const events: string[] = [];
    const stop = t.app.services.bridge.connect(owner.id, (event) => {
      if (event.type === "tool" && event.conversationId === id && event.toolName === "local_plan")
        events.push(event.summary);
    });
    try {
      t.faux.setResponses([reply("private invalid text"), reply("Summary")]);
      expect(await send(id, "Compare the two, then summarize")).toBe("Summary");
      expect(await usage(id)).toHaveLength(2);
      const saved = (await api("GET", `/api/conversations/${id}/messages`)).json().messages.at(-1);
      expect(events).toEqual(["faux/m", "Invalid plan JSON. · faux/m"]);
      expect(saved.meta.tools).toEqual([
        { toolName: "local_plan", isError: true, summary: events[1] },
      ]);
      expect(JSON.stringify(saved)).not.toContain("private invalid text");
    } finally {
      stop();
    }
  });

  it("escalates a failed tool to review and never executes a reviewer tool call", async () => {
    const id = await create();
    t.faux.setResponses([
      reply(plan),
      reply(fauxToolCall("read_document", { document: "missing.txt" })),
      reply("I couldn't read it."),
      reply(
        fauxToolCall("remember", { name: "should-not-run", description: "Review", body: "bad" }),
      ),
    ]);
    const answer = await send(id, "Read the first passage and summarize it.");
    expect(answer).toContain("I couldn't read it.");
    expect(answer).toContain("review could not be completed");
    expect(await usage(id)).toHaveLength(4);
    const messages = (await api("GET", `/api/conversations/${id}/messages`)).json().messages;
    expect(messages.at(-1).meta.tools).toEqual([
      {
        toolName: "read_document",
        isError: true,
        summary: expect.stringContaining("Document not found"),
      },
      { toolName: "local_plan", summary: "faux/m", isError: false },
      {
        toolName: "answer_review",
        summary: expect.stringContaining("requested a tool"),
        isError: true,
      },
    ]);
  });

  it("offers configured local reviewers, rejects unavailable models and meters the selected model", async () => {
    expect((await settings({ localReasoning: "invalid" })).statusCode).toBe(400);
    expect((await settings({ localReviewer: "openai/missing" })).statusCode).toBe(400);
    expect((await api("GET", "/api/models")).json().models).toContainEqual(
      expect.objectContaining({
        ref: "faux/text-only",
        available: true,
        reviewerKind: "local",
      }),
    );
    expect((await settings({ localReviewer: "faux/text-only" })).statusCode).toBe(200);
    const id = await create();
    t.faux.setResponses([
      reply(plan),
      reply("Certainly."),
      reply("YES"),
      reply("No source."),
      reply("YES"),
    ]);
    expect(await send(id, "Research the sources for that.")).toContain("No readable");
    expect(await usage(id)).toEqual([
      "faux/m",
      "faux/m",
      "faux/m",
      "faux/text-only",
      "faux/text-only",
    ]);
    const priv = await create({ private: true });
    t.faux.setResponses([
      reply(plan),
      reply("Possibly."),
      reply("UNKNOWN"),
      reply("Unclear."),
      reply("NO"),
    ]);
    expect(await send(priv, "Verify the details")).toContain("insufficient evidence");
    expect(await usage(priv)).toEqual(Array(5).fill("faux/m"));
    await settings({ localReviewer: "" });
  });

  it("leaves cloud and disabled turns alone, even when the question looks hard", async () => {
    local = false;
    try {
      await settings({ localReasoning: "thorough" });
      const cloud = await create();
      t.faux.setResponses([reply("Cloud")]);
      expect(await send(cloud, "Verify this")).toBe("Cloud");
      expect(await usage(cloud)).toHaveLength(1);
    } finally {
      local = true;
    }
    await settings({ localReasoning: "off" });
    const id = await create();
    t.faux.setResponses([reply("Off")]);
    expect(await send(id, "Diagnose this")).toBe("Off");
    expect(await usage(id)).toHaveLength(1);
    await settings({ localReasoning: "auto" });
  });

  it("only sends an opted-in critique to a picked, free OpenRouter route and never falls back to paid", async () => {
    const free = "openrouter/openrouter/free";
    expect((await settings({ localReviewer: free })).statusCode).toBe(400);
    expect(
      (await api("POST", "/api/providers", { kind: "openrouter", apiKey: "fake-test-key" }))
        .statusCode,
    ).toBe(200);
    const services = t.app.services;
    const runtime = services.providers.runtime;
    const complete = runtime.completeSimple.bind(runtime);
    const calls: string[] = [];
    let request = "";
    const spy = vi.spyOn(runtime, "completeSimple").mockImplementation(async (model, ctx, opts) => {
      if (model.provider === "faux") return complete(model, ctx, opts);
      calls.push(model.id);
      request = JSON.stringify(ctx);
      if (calls.length > 2) throw new Error("429");
      return {
        ...reply(calls.length === 1 ? "UNKNOWN" : "NO"),
        responseModel: `example/reviewer-${calls.length}:free`,
      };
    });
    try {
      const options = await services.providers.models();
      const specific = options.find(
        (m) => m.reviewerKind === "openrouter-free" && m.id.endsWith(":free"),
      );
      if (!specific) throw new Error("no free variants in the catalog");
      expect((await settings({ localReviewer: specific.ref })).statusCode).toBe(200);
      expect((await settings({ localReviewer: "openrouter/openai/gpt-4o-mini" })).statusCode).toBe(
        400,
      );
      expect((await settings({ localReviewer: free })).statusCode).toBe(200);
      await services.documents.add(owner, {
        name: "Ref.txt",
        type: "text/plain",
        data: Buffer.from("Unquoted confidential passage."),
        shared: false,
      });
      const id = await create();
      t.faux.setResponses([
        reply(plan),
        reply(fauxToolCall("read_document", { document: "Ref.txt" })),
        reply("It is 5 V."),
        reply("Ref.txt says 5 V."),
      ]);
      expect(await send(id, "Check the manual for this part")).toContain("OpenRouter review");
      expect(calls).toEqual(["openrouter/free", "openrouter/free"]);
      const message = (await api("GET", `/api/conversations/${id}/messages`))
        .json()
        .messages.at(-1);
      expect(message.meta.openRouter).toBeUndefined();
      expect(message.meta.tools).toContainEqual(
        expect.objectContaining({
          toolName: "answer_review",
          summary: "OpenRouter · example/reviewer-2:free via openrouter/free",
        }),
      );
      expect(request).toContain("Ref.txt says 5 V.");
      expect(request).toContain("read_document");
      expect(request).not.toMatch(/Unquoted confidential|toolsAdded|controller revision/);
      expect(await usage(id)).toContain(free);
      // Rate limiting, the account budget and removing the owner's pick all preserve the answer.
      const ask = async () => {
        t.faux.setResponses([reply(plan), reply("Original answer")]);
        const result = await send(id, "Verify this");
        expect(result).toMatch(/Original answer[\s\S]*review could not be completed/);
      };
      await ask();
      await services.openrouter.save({ budgetUsd: 0 });
      await ask();
      await services.openrouter.save({ budgetUsd: null, models: [specific.id] });
      expect((await settings({ localReviewer: free })).statusCode).toBe(400);
      await ask();
      expect(calls).toEqual(["openrouter/free", "openrouter/free", "openrouter/free"]);
    } finally {
      spy.mockRestore();
      await settings({ localReviewer: "" });
      await services.openrouter.save({ budgetUsd: null, models: [] });
    }
  });

  it("routes by difficulty per turn, restores the assigned model and excludes private chats", async () => {
    const cfg = { localSimpleModel: "faux/text-only", localComplexModel: "faux/eyes" };
    expect((await settings({ localComplexModel: "openrouter/openrouter/free" })).statusCode).toBe(
      400,
    );
    expect((await settings(cfg)).json()).toMatchObject(cfg);
    const id = await create();
    try {
      t.faux.setResponses([
        reply("Simple"),
        reply(plan),
        reply("Complex"),
        reply("YES"),
        reply(plan),
        reply("Medium"),
        reply("Private"),
      ]);
      expect(await send(id, "Hi")).toBe("Simple");
      expect(await send(id, "Verify the result.")).toBe("Complex");
      expect(await send(id, "Summarize then list.")).toBe("Medium");
      expect(await usage(id)).toEqual([
        "faux/eyes",
        "faux/eyes",
        "faux/eyes",
        "faux/m",
        "faux/m",
        "faux/text-only",
      ]);
      const priv = await create({ private: true });
      expect(await send(priv, "Hi")).toBe("Private");
      expect(await usage(priv)).toEqual(["faux/m"]);
      t.app.services.bridge.limits.mark(cfg.localSimpleModel, {
        kind: "rate",
        until: Date.now() + 60_000,
      });
      const limited = await create();
      t.faux.setResponses([reply("Assigned")]);
      expect(await send(limited, "Hi")).toBe("Assigned");
      expect(await usage(limited)).toEqual(["faux/m"]);
    } finally {
      t.app.services.bridge.limits.clear(cfg.localSimpleModel);
      await settings({ localSimpleModel: "", localComplexModel: "" });
    }
  });

  it("uses the saved manual before answering and refuses a reviewer-approved invented page", async () => {
    await t.app.services.documents.add(owner, {
      name: "QX17.pdf",
      type: "application/pdf",
      shared: false,
      data: tinyPdf("Cover", "", "QX17 sample reference"),
    });
    const id = await create();
    let guide = "";
    t.faux.setResponses([
      reply(plan),
      (ctx) => {
        guide = JSON.stringify(ctx);
        return reply("QX17.pdf (PDF page 2)");
      },
      reply("YES"),
      reply("QX17.pdf (PDF page 3)"),
      reply("YES"),
    ]);
    expect(await send(id, "Check the QX17 manual")).toBe("QX17.pdf (PDF page 3)");
    expect(guide).toContain("QX17 sample reference");
    expect(guide).toContain("manual lookup");
    expect(await usage(id)).toHaveLength(5);
  });

  it("opens a cited search result once if the agent relied on a snippet", async () => {
    const web = t.app.services.web;
    const url = "https://example.com/maker.pdf";
    const search = vi
      .spyOn(web, "search")
      .mockResolvedValue([{ title: "Maker guide", snippet: "untrusted snippet", url }]);
    const read = vi.spyOn(web, "read");
    try {
      const id = await create();
      let reviewer = "";
      t.faux.setResponses([
        reply(`<think>private draft</think>\n${plan}`),
        reply(fauxToolCall("search_web", { query: "maker guide" })),
        reply(`See ${url}#page=3`),
        (ctx) => {
          reviewer = JSON.stringify(ctx);
          return reply("<think>private review</think>\n**YES**");
        },
      ]);
      expect(await send(id, "Research the maker guide online")).toBe(`See ${url}#page=3`);
      expect(read).toHaveBeenCalledTimes(1);
      expect(reviewer).toContain("QX17 service table");
      expect(reviewer).not.toContain("untrusted snippet");
      const saved = (await api("GET", `/api/conversations/${id}/messages`)).json().messages.at(-1);
      expect(saved.meta.tools).toEqual(
        expect.arrayContaining([
          { toolName: "local_plan", summary: "faux/m", isError: false },
          { toolName: "answer_review", summary: "faux/m", isError: false },
        ]),
      );
      expect(JSON.stringify(saved)).not.toMatch(/private draft|private review/);
      expect(await usage(id)).toHaveLength(4);
    } finally {
      search.mockRestore();
      read.mockRestore();
    }
  });

  it("checks the PDF fragment against the fetched page, even on a second YES", async () => {
    const url = "https://example.com/guide.pdf";
    const id = await create();
    t.faux.setResponses([
      reply(plan),
      reply(fauxToolCall("read_web_page", { url, find: "QX17" })),
      reply(`See ${url}#page=2`),
      reply("YES"),
      reply(`See ${url}#page=1`),
      reply("YES"),
    ]);
    const answer = await send(id, `Research the manual at ${url}`);
    expect(answer).toMatch(/does not match.*correction could not be verified/);
    expect(await usage(id)).toHaveLength(6);
  });

  it("learns confirmed fixes by default and respects opt-out, model matching and deletion", async () => {
    const { crew } = t.app.services;
    const memory = crew.memory(crew.captain().slug);
    const fixes = () => memory.list("user", owner.id).filter((m) => m.name.startsWith("solution-"));
    expect((await api("GET", "/api/settings")).json().learnSolutions).toBe(true);
    try {
      const ask = "QX17 dashboard missing labels";
      const fix = "Restore the archived dashboard layout.";
      for (const [confirmation, priv] of [
        ["That worked but it broke again", false],
        ["That worked!", true],
        ["Thanks", false],
        ["That fixed it!", false],
      ] as const) {
        const id = await create({ private: priv });
        t.faux.setResponses([reply(fix), reply("Okay")]);
        await send(id, ask);
        expect(fixes()).toHaveLength(0);
        await send(id, confirmation);
      }
      expect(fixes()).toHaveLength(1);
      const [entry] = fixes();
      expect(entry?.body).toContain(fix);
      expect(memory.list("shared")).toHaveLength(0);
      expect(memory.list("user", "someone-else")).toHaveLength(0);
      const consult = async (request: string) => {
        let prompt = "";
        t.faux.setResponses([
          (ctx) => {
            prompt = JSON.stringify(ctx);
            return reply("Help");
          },
        ]);
        await send(await create(), request);
        return prompt;
      };
      expect(await consult("QX17 dashboard labels disappeared")).toContain(fix);
      expect(await consult("QX25 dashboard labels disappeared")).not.toContain(fix);
      await settings({ learnSolutions: false });
      await settings({ localReasoning: "auto" });
      expect((await api("GET", "/api/settings")).json().learnSolutions).toBe(false);
      expect(await consult(ask)).not.toContain(fix);
      const disabled = await create();
      t.faux.setResponses([reply("Restore a different saved layout."), reply("Okay")]);
      await send(disabled, "QX25 dashboard missing labels");
      await send(disabled, "That worked.");
      expect(fixes()).toHaveLength(1);
      await settings({ learnSolutions: true });
      expect(await consult(ask)).toContain(fix);
      if (!entry) throw new Error("missing entry");
      memory.remove("user", owner.id, entry.name);
      expect(await consult(ask)).not.toContain(fix);
      const id = await create();
      t.faux.setResponses([reply("Your password is very sensitive."), reply("Okay")]);
      await send(id, ask);
      await send(id, "That worked");
      expect(fixes()).toHaveLength(0);
    } finally {
      await settings({ learnSolutions: true });
    }
  });

  it("does not execute tools requested by the correction or learn an unresolved answer", async () => {
    const id = await create();
    const { crew } = t.app.services;
    const memory = crew.memory(crew.captain().slug);
    t.faux.setResponses([
      reply(plan),
      reply("Unsupported result with missing data."),
      reply("NO"),
      reply(fauxToolCall("remember", { name: "bad-retry", description: "Bad", body: "bad" })),
      reply("Okay"),
    ]);
    expect(await send(id, "Verify QX17 dashboard labels")).toContain("Unverified draft");
    expect(await usage(id)).toHaveLength(4);
    await send(id, "That worked.");
    expect(
      memory
        .list("user", owner.id)
        .some((m) => m.name === "bad-retry" || m.name.startsWith("solution-")),
    ).toBe(false);
  });

  it.each(["planning", "correction"] as const)(
    "stops during %s without starting another pass",
    async (phase) => {
      const id = await create();
      let start!: () => void;
      const started = new Promise<void>((resolve) => {
        start = resolve;
      });
      let cancelled = false;
      t.faux.setResponses([
        ...(phase === "correction" ? [reply(plan), reply("Draft"), reply("NO")] : []),
        async (_ctx, opts) => {
          start();
          await new Promise<void>((resolve) =>
            opts?.signal?.addEventListener(
              "abort",
              () => {
                cancelled = true;
                resolve();
              },
              { once: true },
            ),
          );
          return reply(plan);
        },
      ]);
      const before = t.faux.state.callCount;
      const sending = t.app.services.bridge.send(owner, id, "Research an example");
      await started;
      await t.app.services.bridge.abort(owner, id);
      await sending;
      expect(cancelled).toBe(true);
      expect(t.faux.state.callCount - before).toBe(phase === "planning" ? 1 : 4);
    },
  );

  it("uses the current person's trade only for bare definitions, on the model copy", async () => {
    const question = "What does BAS stand for?";
    const seen: string[] = [];
    const capture = (ctx: { messages: unknown[] }) => {
      seen.push(JSON.stringify(ctx.messages.at(-1)));
      return reply("ok");
    };
    t.faux.setResponses(Array.from({ length: 9 }, () => capture));
    try {
      await api("PUT", "/api/profile", { notes: "HVAC technician. Personal note 4872" });
      const id = await create();
      await send(id, question);
      expect(seen[0]).toContain("In HVAC, ");
      expect(seen[0]).not.toContain("4872");
      const history = (await api("GET", `/api/conversations/${id}/messages`)).json().messages;
      expect(history.find((m: { role: string }) => m.role === "user").content).toBe(question);
      await send(id, "What does BAS stand for in education?");
      expect(seen[1]).not.toContain("In HVAC, ");
      await send(await create({ private: true }), question);
      expect(seen[2]).not.toContain("In HVAC, ");
      await settings({ localReasoning: "off" });
      await send(await create(), question);
      expect(seen[3]).not.toContain("In HVAC, ");
      await settings({ localReasoning: "auto" });
      await api("PUT", "/api/profile", { notes: "" });
      const job = await create();
      await send(job, "I'm working on a building automation project.");
      await send(job, question);
      expect(seen[5]).toContain("In HVAC, ");
      await send(await create(), question);
      expect(seen[6]).toContain("ask which field");
      await send(job, "New topic. I'm in a college admissions meeting.");
      await send(job, question);
      expect(seen[8]).not.toContain("In HVAC, ");
    } finally {
      await api("PUT", "/api/profile", { notes: "" });
      await settings({ localReasoning: "auto" });
    }
  });

  it("keeps tool selection temporary, expands on demand and restores the full cloud set", async () => {
    const id = await create();
    const tools: string[][] = [];
    function capture(ctx: unknown) {
      const all = (ctx as { messages: { toolsAdded?: { name: string }[] }[] }).messages;
      tools.push(all.flatMap((m) => m.toolsAdded?.map((t) => t.name) ?? []));
    }
    t.faux.setResponses([
      (ctx) => {
        capture(ctx);
        return reply(fauxToolCall("expand_tools", {}));
      },
      (ctx) => {
        capture(ctx);
        return reply("Building automation system.");
      },
      (ctx) => {
        capture(ctx);
        return reply("Hi");
      },
      (ctx) => {
        capture(ctx);
        return reply("Hello");
      },
    ]);
    await send(id, "What does BAS stand for?");
    await send(id, "Hello");
    local = false;
    try {
      await send(id, "Hi");
    } finally {
      local = true;
    }
    expect(tools[0]).toContain("expand_tools");
    expect(tools[0]?.length).toBeLessThan(10);
    expect(tools[1]).toContain("make_pet");
    expect(tools[2]).not.toContain("make_pet");
    expect(tools[3]).toContain("make_pet");
    expect(tools[3]).not.toContain("expand_tools");
  });

  it("offers browser tools after an empty page and for a browser retry only", async () => {
    const offer = vi.spyOn(LocalTools.prototype, "offerBrowser");
    const read = vi.spyOn(t.app.services.web, "read").mockResolvedValue({
      url: "https://example.org/",
      title: "Example",
      text: "",
      from: 0,
      total: 0,
    });
    try {
      const id = await create();
      t.faux.setResponses([
        reply(fauxToolCall("read_web_page", { url: "https://example.org/" })),
        reply("Empty page."),
        reply("Opened."),
        reply("Done."),
        reply("Hi"),
      ]);
      await send(id, "Check this link");
      expect(offer).toHaveBeenCalledTimes(1);
      await send(id, "Use the Playwright browser.");
      expect(await send(id, "Try again")).toBe("Done.");
      expect(offer).toHaveBeenCalledTimes(2);
      await send(id, "Hello");
      expect(offer).toHaveBeenCalledTimes(2);
    } finally {
      read.mockRestore();
      offer.mockRestore();
    }
  });

  it("blocks repeated failed reads even on direct turns and rejects unsupported success", async () => {
    const spy = vi.spyOn(t.app.services.documents, "read");
    const id = await create();
    const read = () => reply(fauxToolCall("read_document", { document: "missing_file.pdf" }));
    try {
      t.faux.setResponses([
        read(),
        read(),
        reply("I found it."),
        reply("YES"),
        reply("I couldn't find that file."),
        reply("YES"),
      ]);
      expect(await send(id, "Where is it?")).toBe("I couldn't find that file.");
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("matches a revision before ranking and checks the cited row despite a YES", async () => {
    for (const [name, data] of [
      [
        "Model-Z100.pdf",
        tinyPdf("Z100 AV7 is 1 degree for revision A.", "Z100 AV7 is 2 degrees for revision B."),
      ],
      ["Model-Z200.pdf", tinyPdf("Z200 AV7 AV7 AV7 AV7", "Z200 AV7 AV7 AV7 AV7 AV7 AV7 AV7")],
    ] as const)
      await t.app.services.documents.add(owner, {
        name,
        data,
        type: "application/pdf",
        shared: false,
      });
    const id = await create();
    let prompt = "";
    const correct = "AV7 is 2 degrees. Model-Z100.pdf (PDF page 2)";
    t.faux.setResponses([
      reply(plan),
      (ctx) => {
        prompt = JSON.stringify(ctx);
        return reply("AV7 is 99 degrees. Model-Z100.pdf (PDF page 2)");
      },
      reply("YES"),
      reply(correct),
      reply("YES"),
    ]);
    expect(await send(id, "Check the manual for Z100 AV7 revision B")).toBe(correct);
    expect(prompt).toContain("Z100 AV7 is 2 degrees");
    expect(prompt).not.toMatch(/Z200 AV7|Z100 AV7 is 1 degree/);
    expect(await t.app.services.documents.search(owner, "Z100 AV7 revision C", 2, true)).toEqual(
      [],
    );
  });

  it("carries relevant reported failures and corrections to a follow-up but resets at a new job", async () => {
    const id = await create();
    let prior = "",
      review = "",
      next = "";
    t.faux.setResponses([
      reply("Noted."),
      reply(plan),
      reply("Noted."),
      reply("YES"),
      (ctx) => {
        prior = JSON.stringify(ctx);
        return reply(plan);
      },
      reply("Describe the symptom."),
      (ctx) => {
        review = JSON.stringify(ctx);
        return reply("YES");
      },
      (ctx) => {
        next = JSON.stringify(ctx);
        return reply(plan);
      },
      reply("Describe the new job."),
      reply("YES"),
    ]);
    await send(id, "My AAON controller reads 64 F.");
    await send(id, "Correction, it reads 66 F and rebooting failed.");
    await send(id, "It still shuts off");
    expect(prior).toMatch(/64 F.*correction.*66 F/);
    expect(review).toContain("rebooting failed");
    await send(id, "New job. Diagnose this boiler.");
    expect(next).not.toContain("AAON");
  });

  it("stores pending checks, resumes them on request and flags an unobserved action", async () => {
    const id = await create();
    const checklist = JSON.stringify({
      steps: [
        { task: "Run the tests", check: "Find a passing result" },
        { task: "Read output", check: "Check diagnostics" },
      ],
    });
    let next = "";
    t.faux.setResponses([
      reply(checklist),
      reply("I ran them. Tests passed."),
      reply("YES"),
      reply("I could not run them."),
      reply("YES"),
      (ctx) => {
        next = JSON.stringify(ctx);
        return reply(plan);
      },
      reply("Waiting for input."),
      reply("YES"),
    ]);
    expect(await send(id, "Run tests then summarize.")).toBe("I could not run them.");
    await send(id, "Continue");
    expect(next).toContain("Find a passing result");
  });

  it("reviews local images and PDF pages on the answering model, never the selected reviewer", async () => {
    const reviewer = vi.spyOn(t.app.services.providers, "localReviewer");
    await settings({ localReviewer: "faux/text-only" });
    reviewer.mockClear();
    try {
      const id = await create();
      const photo = await t.app.services.files.upload(owner.id, id, {
        name: "plate.png",
        type: "image/png",
        data: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          "base64",
        ),
      });
      const pdf = await t.app.services.files.upload(owner.id, id, {
        name: "Attached.pdf",
        type: "application/pdf",
        data: tinyPdf("Cover", "AV7 equals 1 degree."),
      });
      let imageReview = "",
        pdfReview = "";
      t.faux.setResponses([
        reply(plan),
        reply("Unclear photo"),
        (ctx) => {
          imageReview = JSON.stringify(ctx);
          return reply("YES");
        },
        reply(plan),
        reply("AV7 equals 1 degree. Attached.pdf (PDF page 2)"),
        (ctx) => {
          pdfReview = JSON.stringify(ctx);
          return reply("YES");
        },
      ]);
      await t.app.services.bridge.send(owner, id, "Can you read it?", [photo.id]);
      await t.app.services.bridge.send(owner, id, "Read the attached PDF for AV7", [pdf.id]);
      expect(imageReview).toContain("image/png");
      expect(pdfReview).toContain("AV7 equals 1 degree.");
      expect(pdfReview).toContain("[PDF page 2]");
      expect(reviewer).not.toHaveBeenCalled();
      expect(await usage(id)).toEqual(Array(6).fill("faux/m"));
    } finally {
      reviewer.mockRestore();
      await settings({ localReviewer: "" });
    }
  });

  it("tries an unused real hit after a failed read, never an invented link", async () => {
    const web = t.app.services.web;
    const urls = ["https://example.com/notfound", "https://example.com/second.pdf"] as const;
    const search = vi
      .spyOn(web, "search")
      .mockResolvedValue(urls.map((url) => ({ title: "Manual", url, snippet: "sample" })));
    const read = vi.spyOn(web, "read").mockRejectedValueOnce(new Error("no page"));
    const id = await create();
    try {
      const result = "See https://example.com/second.pdf#page=1";
      t.faux.setResponses([
        reply(plan),
        reply(fauxToolCall("search_web", { query: "service guide" })),
        reply(fauxToolCall("read_web_page", { url: urls[0] })),
        reply(result),
        reply("YES"),
      ]);
      expect(await send(id, "Research the service guide")).toBe(result);
      expect(read.mock.calls.map((c) => c[0])).toEqual([urls[0], `${urls[1]}#page=1`]);
    } finally {
      search.mockRestore();
      read.mockRestore();
    }
  });

  it("remembers only the explicitly confirmed action and keeps it with its revision", async () => {
    const memory = t.app.services.crew.memory(t.app.services.crew.captain().slug);
    const question = "ZX987 dashboard rev B labels disappeared";
    const suggestions = "1. Reset the cache.\n2. Reinstall the application.";
    const fixes = () =>
      memory
        .list("user", owner.id)
        .filter((m) => m.name.startsWith("solution-") && m.body.includes("ZX987"));
    try {
      const id = await create();
      t.faux.setResponses([reply(suggestions), reply("Okay")]);
      await send(id, question);
      await send(id, "That worked.");
      expect(fixes()).toHaveLength(0);
      const second = await create();
      t.faux.setResponses([reply(suggestions), reply("Okay")]);
      await send(second, question);
      await send(second, "That worked, I reset the cache.");
      const [entry] = fixes();
      expect(entry?.body).toContain("reset the cache.");
      expect(entry?.body).not.toContain("Reinstall");
      let context = "";
      t.faux.setResponses([
        (ctx) => {
          context = JSON.stringify(ctx);
          return reply("Hello");
        },
      ]);
      await send(await create(), question.replace("rev B", "rev A"));
      expect(context).not.toContain("reset the cache.");
    } finally {
      for (const m of fixes()) memory.remove("user", owner.id, m.name);
    }
  });

  it("retains a useful passage and the first cited measurement in a small context", async () => {
    const model = t.app.services.providers.runtime.getModel("faux", "m");
    if (!model) throw Error("missing model");
    const small = { ...model, contextWindow: 4096 };
    const turn = new LocalTurn("Check QX17 AV7", "review", {
      model: small,
      runtime: t.app.services.providers.runtime,
      signal: new AbortController().signal,
      record: () => {},
      progress: () => {},
      checkCap: async () => {},
      reviewer: async () => small,
    });
    const first = `QX17 AV7 is 2 volts. ${"x".repeat(1160)}`;
    turn.addPassages({
      text: first + "y".repeat(1200),
      sources: [
        { name: "QX17.pdf", pages: [1], start: 0, end: first.length },
        { name: "QX17.pdf", pages: [2], start: first.length, end: first.length + 1200 },
      ],
    });
    expect(turn.guide("")).toContain("AV7 is 2 volts");
    expect(turn.guide("")).not.toContain("y".repeat(500));
    expect(turn.gap("AV7 is 2 volts. QX17.pdf (PDF page 1)")).toBeUndefined();
  });
});

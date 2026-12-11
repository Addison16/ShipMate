import { fauxThinking, fauxToolCall, fauxAssistantMessage as reply } from "@earendil-works/pi-ai";
import { usageEvents, users } from "@shipmate/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { UserRow } from "./auth.js";
import { effortFor, parseVerdict, TurnEvidence } from "./local-reasoning.js";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

const plan = JSON.stringify({
  steps: [
    { task: "Identify the controller revision", check: "Match the nameplate" },
    { task: "Read the applicable table", check: "Compare the units" },
  ],
});

describe("local effort", () => {
  it("reserves extra passes for harder requests and honors the owner setting", () => {
    expect(effortFor("auto", "What does BAS stand for?")).toBe("direct");
    expect(effortFor("auto", "Compare A and B, then summarize.")).toBe("plan");
    expect(effortFor("auto", "1. Open the log\n2. Check errors\n3. Summarize")).toBe("review");
    expect(effortFor("auto", "Diagnose this compressor fault")).toBe("review");
    expect(effortFor("auto", "Daikin VRV error code U4")).toBe("review");
    expect(effortFor("off", "Verify these claims")).toBe("direct");
    expect(effortFor("thorough", "Hi")).toBe("review");
  });

  it("accepts a single word and rejects an ambiguous response", () => {
    expect(parseVerdict("Yes.").verdict).toBe("yes");
    expect(parseVerdict("NO")).toMatchObject({ verdict: "no" });
    expect(parseVerdict("UNKNOWN").verdict).toBe("unknown");
    expect(() => parseVerdict("Maybe.")).toThrow();
    expect(() => parseVerdict("Yes, but not all claims")).toThrow();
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

describe.skipIf(!db)("local reasoning through Pi", () => {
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
    expect(answer).toContain("Answer review");
    expect(answer).toContain("Table.txt lists 5 volts");
    expect(answer).not.toContain("No readable");
    expect(await send(id, "Thanks")).toBe("Done.");
    expect(next).not.toContain("Identify the controller revision");
    expect(next).toContain("Table.txt lists 5 volts");
    expect(await usage(id)).toEqual(Array(6).fill("faux/m"));
  });

  it("defaults to plan only for a sequence and recovers from a malformed plan", async () => {
    const id = await create();
    t.faux.setResponses([reply("invalid"), reply("Summary")]);
    expect(await send(id, "Compare the two, then summarize")).toBe("Summary");
    expect(await usage(id)).toHaveLength(2);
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
      "read_document",
      { toolName: "local_plan", summary: "faux/m", isError: false },
      { toolName: "answer_review", summary: "faux/m", isError: true },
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
    t.faux.setResponses([reply(plan), reply("Certainly."), reply("YES")]);
    expect(await send(id, "Research the sources for that.")).toContain("No readable");
    expect(await usage(id)).toEqual(["faux/m", "faux/m", "faux/text-only"]);
    const priv = await create({ private: true });
    t.faux.setResponses([reply(plan), reply("Possibly."), reply("UNKNOWN")]);
    expect(await send(priv, "Verify the details")).toContain("insufficient evidence");
    expect(await usage(priv)).toEqual(Array(3).fill("faux/m"));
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
      if (calls.length > 1) throw new Error("429");
      return reply("UNKNOWN");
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
      ]);
      expect(await send(id, "Check the manual for this part")).toContain("OpenRouter review");
      expect(calls).toEqual(["openrouter/free"]);
      expect(request).toContain("It is 5 V.");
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
      expect(calls).toEqual(["openrouter/free", "openrouter/free"]);
    } finally {
      spy.mockRestore();
      await settings({ localReviewer: "" });
      await services.openrouter.save({ budgetUsd: null, models: [] });
    }
  });

  it("stops during planning without starting the main agent", async () => {
    const id = await create();
    let start!: () => void;
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    let cancelled = false;
    t.faux.setResponses([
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
    expect(t.faux.state.callCount - before).toBe(1);
  });
});

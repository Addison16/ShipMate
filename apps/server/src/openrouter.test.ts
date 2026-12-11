import type { OpenRouterResponse, ServerEvent } from "@shipmate/core";
import { crewMembers, usageEvents, users } from "@shipmate/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

const db = TEST_DATABASE_URL;

/** A stand-in for OpenRouter's API, answering the way its docs show. */
function fakeOpenRouter() {
  const calls: Array<{ path: string; auth: string | null }> = [];
  let down = false;
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ path: url.pathname, auth });
    if (down) throw new TypeError("fetch failed");
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url.pathname === "/api/v1/key") {
      if (auth !== "Bearer sk-or-good") return json({ error: { message: "nope" } }, 401);
      return json({
        data: {
          label: "sk-or-v1-abc...xyz",
          limit: 20,
          limit_remaining: 12.5,
          limit_reset: "monthly",
          usage: 31.25,
          usage_daily: 0.5,
          usage_weekly: 3,
          usage_monthly: 7.5,
          is_free_tier: false,
        },
      });
    }
    if (url.pathname === "/api/v1/credits") {
      if (auth !== "Bearer mgmt-good") return json({ error: { message: "nope" } }, 403);
      return json({ data: { total_credits: 50, total_usage: 31.25 } });
    }
    if (url.pathname === "/api/v1/models") {
      return json({
        data: [
          {
            id: "openai/gpt-4o-mini",
            name: "OpenAI: GPT-4o-mini",
            created: 1721260800,
            context_length: 128000,
            pricing: { prompt: "0.00000015", completion: "0.0000006" },
            architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
            supported_parameters: ["tools", "temperature"],
          },
          {
            id: "someone/brand-new:free",
            name: "Someone: Brand New (free)",
            created: 1790000000,
            context_length: 32000,
            pricing: { prompt: "0", completion: "0" },
            architecture: { input_modalities: ["text"], output_modalities: ["text"] },
            supported_parameters: [],
          },
          {
            id: "someone/painter",
            name: "Painter",
            pricing: { prompt: "0", completion: "0.00004" },
            architecture: { input_modalities: ["text"], output_modalities: ["image"] },
          },
        ],
      });
    }
    return json({}, 404);
  }) as typeof fetch;
  return {
    fetch: f,
    calls,
    setDown: (v: boolean) => {
      down = v;
    },
  };
}

describe.skipIf(!db)("OpenRouter page", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let cookie = "";
  const fake = fakeOpenRouter();
  const api = (method: "GET" | "POST" | "PUT" | "PATCH", url: string, body?: unknown) =>
    t.app.inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as object } : {}),
      headers: { cookie },
    });

  beforeAll(async () => {
    t = await testApp(db as string, { openrouterFetch: fake.fetch });
    const res = await t.app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { email: "o@example.com", displayName: "Addison", password: "correct horse" },
    });
    cookie = String(res.headers["set-cookie"]).split(";")[0] ?? "";
    await api("PUT", "/api/settings", { defaultModel: "faux/m" });
  });
  afterAll(async () => {
    await t?.app.close();
  });

  it("says when no OpenRouter key is saved", async () => {
    const res = (await api("GET", "/api/openrouter")).json() as OpenRouterResponse;
    expect(res).toMatchObject({ configured: false, key: null, credits: null, budgetUsd: null });
    expect(fake.calls).toHaveLength(0);
  });

  it("reads the key's usage and limit, and the balance with a management key", async () => {
    const added = await api("POST", "/api/providers", { kind: "openrouter", apiKey: "sk-or-good" });
    expect(added.statusCode).toBe(200);
    let res = (await api("GET", "/api/openrouter")).json() as OpenRouterResponse;
    expect(res.configured).toBe(true);
    expect(res.key).toMatchObject({
      limitMicroUsd: 20_000_000,
      remainingMicroUsd: 12_500_000,
      limitReset: "monthly",
      usedMonthMicroUsd: 7_500_000,
    });
    expect(res.credits).toBeNull();
    expect(res.hasManagementKey).toBe(false);

    res = (
      await api("PUT", "/api/openrouter/settings", { managementKey: "mgmt-good" })
    ).json() as OpenRouterResponse;
    expect(res.hasManagementKey).toBe(true);
    expect(res.credits).toEqual({
      totalMicroUsd: 50_000_000,
      usedMicroUsd: 31_250_000,
      leftMicroUsd: 18_750_000,
    });
    // The management key goes only to /credits, the API key only to /key.
    for (const c of fake.calls) {
      if (c.path === "/api/v1/credits") expect(c.auth).toBe("Bearer mgmt-good");
      if (c.path === "/api/v1/key") expect(c.auth).toBe("Bearer sk-or-good");
    }
    // Neither key is ever sent back to the browser.
    expect(JSON.stringify(res)).not.toMatch(/mgmt-good|sk-or-good/);
  });

  it("says plainly when a key is refused", async () => {
    await api("PUT", "/api/openrouter/settings", { managementKey: "mgmt-bad" });
    const res = (await api("GET", "/api/openrouter")).json() as OpenRouterResponse;
    expect(res.credits).toBeNull();
    expect(res.creditsError).toMatch(/management key/);
    const cleared = (
      await api("PUT", "/api/openrouter/settings", { managementKey: "" })
    ).json() as OpenRouterResponse;
    expect(cleared).toMatchObject({ hasManagementKey: false, credits: null, creditsError: null });
  });

  it("lists chat models from OpenRouter, marking ones this Shipmate can run", async () => {
    const res = (await api("GET", "/api/openrouter/models")).json() as {
      models: Array<Record<string, unknown>>;
      live: boolean;
    };
    expect(res.live).toBe(true);
    // The picture-only model is left out.
    expect(res.models.map((m) => m.id)).toEqual(["openai/gpt-4o-mini", "someone/brand-new:free"]);
    expect(res.models[0]).toMatchObject({
      inPerMillion: 0.15,
      outPerMillion: 0.6,
      images: true,
      tools: true,
      free: false,
      usable: true,
    });
    expect(res.models[1]).toMatchObject({ free: true, usable: false });
  });

  it("only offers the picked OpenRouter models in pickers", async () => {
    const before = (await api("GET", "/api/models")).json().models as Array<{ provider: string }>;
    expect(before.filter((m) => m.provider === "openrouter").length).toBeGreaterThan(50);
    const picked = await api("PUT", "/api/openrouter/settings", {
      models: ["openai/gpt-4o-mini"],
    });
    expect(picked.json().picked).toEqual(["openai/gpt-4o-mini"]);
    const after = (await api("GET", "/api/models")).json().models as Array<{
      provider: string;
      id: string;
    }>;
    expect(after.filter((m) => m.provider === "openrouter").map((m) => m.id)).toEqual([
      "openai/gpt-4o-mini",
    ]);
    // Other providers are untouched.
    expect(after.some((m) => m.provider === "faux")).toBe(true);
    await api("PUT", "/api/openrouter/settings", { models: [] });
  });

  it("adds up this month's OpenRouter spend by model, person and agent", async () => {
    const [captain] = await t.app.db.select().from(crewMembers).limit(1);
    const me = (await api("GET", "/api/auth/me")).json().user as { id: string };
    await t.app.db.insert(usageEvents).values([
      {
        userId: me.id,
        crewMemberId: captain?.id ?? null,
        model: "openrouter/openai/gpt-4o-mini",
        inputTokens: 100,
        outputTokens: 50,
        costMicroUsd: 1_500_000,
      },
      {
        userId: me.id,
        crewMemberId: captain?.id ?? null,
        model: "openrouter/openai/gpt-4o-mini",
        inputTokens: 10,
        costMicroUsd: 500_000,
      },
      { userId: me.id, model: "faux/m", costMicroUsd: 9_000_000 },
    ]);
    const res = (await api("GET", "/api/openrouter")).json() as OpenRouterResponse;
    expect(res.spend.totalMicroUsd).toBe(2_000_000);
    expect(res.spend.byModel).toEqual([
      expect.objectContaining({
        id: "openrouter/openai/gpt-4o-mini",
        costMicroUsd: 2_000_000,
        calls: 2,
        tokens: 160,
      }),
    ]);
    expect(res.spend.byUser).toEqual([
      expect.objectContaining({ name: "Addison", costMicroUsd: 2_000_000 }),
    ]);
    expect(res.spend.byCrew[0]).toMatchObject({ id: captain?.slug, costMicroUsd: 2_000_000 });
  });

  it("stops OpenRouter turns at Shipmate's monthly limit, and only those", async () => {
    await api("PUT", "/api/openrouter/settings", { budgetUsd: 2 });
    await expect(
      t.app.services.openrouter.checkBudget("openrouter/openai/gpt-4o-mini"),
    ).rejects.toThrow(/reached this month's limit/);
    await expect(t.app.services.openrouter.checkBudget("faux/m")).resolves.toBeUndefined();
    await api("PUT", "/api/openrouter/settings", { budgetUsd: 5 });
    await expect(
      t.app.services.openrouter.checkBudget("openrouter/openai/gpt-4o-mini"),
    ).resolves.toBeUndefined();

    // A chat with an agent on OpenRouter is refused once the limit is used.
    await api("PUT", "/api/openrouter/settings", { budgetUsd: 1 });
    await api("PUT", "/api/settings", { defaultModel: "openrouter/openai/gpt-4o-mini" });
    const conv = (await api("POST", "/api/conversations", {})).json().conversation as {
      id: string;
    };
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString()) as ServerEvent));
    ws.send(JSON.stringify({ type: "send", conversationId: conv.id, text: "hi" }));
    const end = Date.now() + 5000;
    while (Date.now() < end && !events.some((e) => e.type === "error")) {
      await new Promise((r) => setTimeout(r, 20));
    }
    ws.terminate();
    const err = events.find((e) => e.type === "error");
    expect(err?.type === "error" ? err.message : null).toMatch(/OpenRouter has reached/);
    await api("PUT", "/api/settings", { defaultModel: "faux/m" });
    await api("PUT", "/api/openrouter/settings", { budgetUsd: null });
    await t.app.db.delete(usageEvents).where(eq(usageEvents.model, "faux/m"));
  });

  it("shows the model from each streamed OpenRouter reply and forgets it on the next request", async () => {
    const [owner] = await t.app.db.select().from(users).limit(1);
    if (!owner) throw new Error("missing owner");
    await api("POST", "/api/providers", { kind: "openrouter", apiKey: "sk-or-good" });
    const requested = "openrouter/free";
    const { providers, bridge } = t.app.services;
    const runtime = providers.runtime;
    const stream = runtime.streamSimple.bind(runtime);
    const routes = ["example/alpha:free", "example/beta:free", requested];
    // Mock only HTTP. Exercise Pi's real streaming adapter, including its responseModel field.
    const spy = vi.spyOn(runtime, "streamSimple").mockImplementation((model, ctx, options) =>
      stream(model, ctx, {
        ...options,
        fetch: async () => {
          const model = routes.shift();
          const chunk = (content: string, finish_reason: string | null) =>
            JSON.stringify({
              id: "gen-test",
              object: "chat.completion.chunk",
              model,
              choices: [{ index: 0, delta: { content }, finish_reason }],
            });
          return new Response(
            `data: ${chunk("Hello", null)}\n\ndata: ${chunk("!", "stop")}\n\ndata: [DONE]\n\n`,
            { headers: { "content-type": "text/event-stream" } },
          );
        },
      }),
    );
    const events: ServerEvent[] = [];
    const stop = bridge.connect(owner.id, (e) => events.push(e));
    try {
      expect(
        (await api("PUT", "/api/settings", { defaultModel: "openrouter/openrouter/free" }))
          .statusCode,
      ).toBe(200);
      const id = (await api("POST", "/api/conversations", {})).json().conversation.id;
      for (const text of ["Hi", "Again", "Once more"]) await bridge.send(owner, id, text);
      const { messages } = (await api("GET", `/api/conversations/${id}/messages`)).json();
      expect(
        messages
          .filter((m: { role: string }) => m.role === "assistant")
          .map((m: { meta: { openRouter: unknown } }) => m.meta.openRouter),
      ).toEqual([
        { requested, resolved: "example/alpha:free" },
        { requested, resolved: "example/beta:free" },
        { requested },
      ]);
      const beforeFirstWord = events.slice(
        0,
        events.findIndex((e) => e.type === "delta"),
      );
      expect(beforeFirstWord).toContainEqual(
        expect.objectContaining({
          type: "reply_progress",
          progress: expect.objectContaining({
            openRouter: { requested, resolved: "example/alpha:free" },
          }),
        }),
      );
      expect(spy).toHaveBeenCalledTimes(3);
    } finally {
      stop();
      spy.mockRestore();
      await api("PUT", "/api/settings", { defaultModel: "faux/m" });
    }
  });

  it("is for admins, and only the owner changes it", async () => {
    const invite = await api("POST", "/api/users", {
      email: "m@example.com",
      displayName: "Member",
      password: "correct horse 2",
      role: "member",
    });
    expect(invite.statusCode).toBe(200);
    const login = await t.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "m@example.com", password: "correct horse 2" },
    });
    const member = String(login.headers["set-cookie"]).split(";")[0] ?? "";
    const as = (method: "GET" | "PUT", url: string, body?: unknown) =>
      t.app.inject({
        method,
        url,
        headers: { cookie: member },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
    expect((await as("GET", "/api/openrouter")).statusCode).toBe(403);
    expect((await as("PUT", "/api/openrouter/settings", { budgetUsd: 1 })).statusCode).toBe(403);
  });

  it("falls back to pi's catalog when OpenRouter can't be reached", async () => {
    const fresh = new (
      t.app.services.openrouter
        .constructor as typeof import("./services/openrouter.js").OpenRouterService
    )({
      db: t.app.db,
      vault: undefined as never,
      settings: t.app.services.settings,
      providers: t.app.services.providers,
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch,
    });
    const res = await fresh.models();
    expect(res.live).toBe(false);
    expect(res.models.length).toBeGreaterThan(50);
    expect(res.models.every((m) => m.usable)).toBe(true);
  });
});

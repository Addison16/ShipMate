import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ServerEvent } from "@shipmate/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { answerBy, TEST_DATABASE_URL, tasksSettled, testApp } from "./testing.js";

const db = TEST_DATABASE_URL;

describe.skipIf(!db)("Shipmate server", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let ownerCookie = "";
  const cookieOf = (res: { headers: Record<string, unknown> }) =>
    String(res.headers["set-cookie"]).split(";")[0] ?? "";

  beforeAll(async () => {
    t = await testApp(db as string);
  });
  afterAll(async () => {
    await t?.app.close();
  });

  const api = (
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    body?: unknown,
    cookie = ownerCookie,
  ) =>
    t.app.inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as object } : {}),
      headers: { cookie },
    });

  it("runs first-time setup once and seeds the renamed Captain", async () => {
    const me = await api("GET", "/api/auth/me", undefined, "");
    expect(me.json()).toEqual({ user: null, setupRequired: true });
    const res = await api(
      "POST",
      "/api/setup",
      {
        email: "Owner@Example.com",
        displayName: "Addison",
        password: "correct horse",
        captainName: "Skipper",
      },
      "",
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().user.role).toBe("owner");
    ownerCookie = cookieOf(res);
    const again = await api(
      "POST",
      "/api/setup",
      { email: "second@example.com", displayName: "x", password: "12345678" },
      "",
    );
    expect(again.statusCode).toBe(409);
    const crew = (await api("GET", "/api/crew")).json().crew;
    // The Captain plus the Shipwright (the Shipyard's default coder) and the Bosun (its reviewer).
    expect(crew.map((c: { slug: string }) => c.slug).sort()).toEqual([
      "bosun",
      "captain",
      "shipwright",
    ]);
    expect(crew.find((c: { slug: string }) => c.slug === "captain")).toMatchObject({
      slug: "captain",
      name: "Skipper",
      captain: true,
      status: "active",
    });
  });

  it("marks the sign-in cookie Secure only when the browser came in over https", async () => {
    const login = (headers: Record<string, string>) =>
      t.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: "owner@example.com", password: "correct horse" },
        headers,
      });
    // Plain http at a LAN address: a Secure cookie would be dropped and sign-in would do nothing.
    const http = await login({});
    expect(http.statusCode).toBe(200);
    expect(String(http.headers["set-cookie"])).not.toMatch(/Secure/);
    // Through a trusted proxy that terminated https.
    const https = await login({ "x-forwarded-proto": "https" });
    expect(String(https.headers["set-cookie"])).toMatch(/Secure/);
    const wrong = await t.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "owner@example.com", password: "nope" },
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error).toBe("Wrong email or password.");
  });

  it("requires sign-in and enforces roles", async () => {
    expect((await api("GET", "/api/crew", undefined, "")).statusCode).toBe(401);
    const created = await api("POST", "/api/users", {
      email: "kid@example.com",
      displayName: "Kid",
      password: "password1",
      role: "member",
    });
    expect(created.statusCode).toBe(200);
    const login = await api(
      "POST",
      "/api/auth/login",
      { email: "kid@example.com", password: "password1" },
      "",
    );
    const memberCookie = cookieOf(login);
    expect((await api("GET", "/api/users", undefined, memberCookie)).statusCode).toBe(403);
    expect((await api("POST", "/api/providers", { kind: "ollama" }, memberCookie)).statusCode).toBe(
      403,
    );
    const bad = await api(
      "POST",
      "/api/auth/login",
      { email: "kid@example.com", password: "nope" },
      "",
    );
    expect(bad.statusCode).toBe(401);
  });

  it("keeps appearance preferences per user", async () => {
    const before = (await api("GET", "/api/auth/me")).json().user;
    expect(before.preferences).toEqual({
      themeMode: "auto",
      colorTheme: "harbor",
      style: "plain",
      customTheme: null,
      toolCallDisplay: "collapsed",
      appsInBackground: true,
      appsOpenThemselves: true,
    });
    expect(
      (await api("PATCH", "/api/auth/preferences", { themeMode: "dark" }, "")).statusCode,
    ).toBe(401);
    const res = await api("PATCH", "/api/auth/preferences", { themeMode: "dark" });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.preferences).toEqual({
      themeMode: "dark",
      colorTheme: "harbor",
      style: "plain",
      customTheme: null,
      toolCallDisplay: "collapsed",
      appsInBackground: true,
      appsOpenThemselves: true,
    });
    const both = await api("PATCH", "/api/auth/preferences", {
      colorTheme: "coral-reef",
      style: "plain",
      customTheme: null,
    });
    expect(both.json().user.preferences).toEqual({
      themeMode: "dark",
      colorTheme: "coral-reef",
      style: "plain",
      customTheme: null,
      toolCallDisplay: "collapsed",
      appsInBackground: true,
      appsOpenThemselves: true,
    });
    expect((await api("PATCH", "/api/auth/preferences", { colorTheme: "plaid" })).statusCode).toBe(
      400,
    );
    for (const toolCallDisplay of ["expanded", "hidden"]) {
      const patched = await api("PATCH", "/api/auth/preferences", { toolCallDisplay });
      expect(patched.json().user.preferences.toolCallDisplay).toBe(toolCallDisplay);
    }
    expect(
      (await api("PATCH", "/api/auth/preferences", { toolCallDisplay: "never" })).statusCode,
    ).toBe(400);
    // Apps in chats: pausing in the background is each person's own choice.
    const paused = await api("PATCH", "/api/auth/preferences", { appsInBackground: false });
    expect(paused.json().user.preferences.toolCallDisplay).toBe("hidden");
    expect(paused.json().user.preferences.appsInBackground).toBe(false);
    expect(paused.json().user.preferences.colorTheme).toBe("coral-reef");
    // Signed out, the sign-in page gets the owner's colors and words (not light or dark).
    expect((await api("GET", "/api/auth/me", undefined, "")).json().signInLook).toEqual({
      colorTheme: "coral-reef",
      style: "plain",
      customTheme: null,
    });
    expect((await api("GET", "/api/auth/me")).json().signInLook).toBeUndefined();
    // Another user's preferences are untouched.
    const login = await api(
      "POST",
      "/api/auth/login",
      { email: "kid@example.com", password: "password1" },
      "",
    );
    const kid = (await api("GET", "/api/auth/me", undefined, cookieOf(login))).json().user;
    expect(kid.preferences).toEqual({
      themeMode: "auto",
      colorTheme: "harbor",
      style: "plain",
      customTheme: null,
      toolCallDisplay: "collapsed",
      appsInBackground: true,
      appsOpenThemselves: true,
    });
  });

  it("saves mobile navigation without accepting empty, duplicate or unknown shortcuts", async () => {
    const mobileNavigation = {
      swipe: false,
      inChats: true,
      labels: false,
      shortcuts: ["servers", "bridge", "menu"],
    };
    expect((await api("PATCH", "/api/auth/preferences", { mobileNavigation })).statusCode).toBe(
      200,
    );
    for (const shortcuts of [
      [],
      ["lists", "lists"],
      ["outside"],
      ["lists", "menu", "search", "servers", "crew", "usage", "health"],
    ]) {
      expect(
        (
          await api("PATCH", "/api/auth/preferences", {
            mobileNavigation: { ...mobileNavigation, shortcuts },
          })
        ).statusCode,
      ).toBe(400);
    }
    expect((await api("GET", "/api/auth/me")).json().user.preferences.mobileNavigation).toEqual(
      mobileNavigation,
    );
  });

  it("stores provider keys encrypted and never returns them", async () => {
    const res = await api("POST", "/api/providers", { kind: "anthropic", apiKey: "sk-ant-secret" });
    expect(res.statusCode).toBe(200);
    expect(res.json().provider).toMatchObject({ kind: "anthropic", hasSecret: true });
    expect(res.body).not.toContain("sk-ant-secret");
    const models = (await api("GET", "/api/models")).json().models;
    expect(
      models.find((m: { ref: string }) => m.ref === "anthropic/claude-sonnet-5-5")?.available,
    ).toBe(true);
    // Pickers ask for the usable ones only.
    const usable = (await api("GET", "/api/models?usable=1")).json().models;
    expect(usable).toEqual(models.filter((m: { available: boolean }) => m.available));
    expect(usable.length).toBeLessThan(models.length);
    expect(
      (
        await api("PATCH", `/api/providers/${res.json().provider.id}`, {
          appAgents: { model: "test", limit: 1 },
        })
      ).statusCode,
    ).toBe(400);
    await api("DELETE", `/api/providers/${res.json().provider.id}`);
    const ollama = await api("POST", "/api/providers", { kind: "ollama", models: ["qwen3:8b"] });
    expect(ollama.json().provider.baseUrl).toBe("http://localhost:11434/v1");
    expect(ollama.json().provider).toMatchObject({
      contextWindow: null,
      modelContexts: {},
      defaultContextWindow: 32768,
    });
    const id = ollama.json().provider.id;
    const sized = await api("PATCH", `/api/providers/${id}`, { contextWindow: 131072 });
    expect(sized.json().provider.contextWindow).toBe(131072);
    expect((await api("PATCH", `/api/providers/${id}`, { contextWindow: 10 })).statusCode).toBe(
      400,
    );
    const cleared = await api("PATCH", `/api/providers/${id}`, { contextWindow: null });
    expect(cleared.json().provider.contextWindow).toBeNull();
    // Photos: a local model gets them once the owner says it can see them.
    const sees = async () =>
      (await api("GET", "/api/models"))
        .json()
        .models.find((m: { ref: string }) => m.ref === "ollama/qwen3:8b")?.images;
    expect(ollama.json().provider).toMatchObject({ vision: null, modelVision: {} });
    expect(await sees()).toBe(false);
    const on = await api("PATCH", `/api/providers/${id}`, { vision: true });
    expect(on.json().provider.vision).toBe(true);
    expect(await sees()).toBe(true);
    await api("PATCH", `/api/providers/${id}`, { vision: null });
    expect(await sees()).toBe(false);
    const kinds = (await api("GET", "/api/providers")).json().kinds;
    expect(kinds.find((k: { kind: string }) => k.kind === "claude-code-cli").auth).toBe("external");
    const cli = await api("POST", "/api/providers", { kind: "claude-code-cli" });
    expect(cli.statusCode).toBe(400);
  });

  it("keeps each model’s maximum on refresh and restores it after removing an owner cap", async () => {
    let limit: number | undefined = 8192;
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        data: [
          {
            id: "small",
            context_length: 65536,
            max_output_tokens: limit,
            capabilities: ["completion", "tools"],
          },
          { id: "large", context_length: 131072, capabilities: ["completion", "tools"] },
        ],
      }),
    );
    const { providers } = t.app.services;
    const info = await providers.create({
      kind: "openai-compatible",
      label: "LocalLimits",
      baseUrl: "http://localhost:9876/v1",
    });
    try {
      await providers.probe(info.id);
      const saved = async () => (await providers.list()).find((p) => p.id === info.id);
      expect(await saved()).toMatchObject({
        maxOutput: null,
        modelMaxOutputs: { small: 8192, large: 131072 },
      });
      const small = () => providers.runtime.getModel("locallimits", "small")?.maxTokens;
      expect(small()).toBe(8192);
      await providers.update(info.id, { maxOutput: 4096 });
      expect(small()).toBe(4096);
      limit = 16384;
      await providers.refreshContexts(info.id);
      expect(small()).toBe(4096);
      await providers.update(info.id, { maxOutput: null });
      expect(small()).toBe(16384);
      limit = undefined;
      await providers.refreshContexts(info.id);
      expect(small()).toBe(65536);
    } finally {
      fetch.mockRestore();
      await providers.remove(info.id);
    }
  });

  it("stores app agents only for an owner's selected local model and preserves other limits", async () => {
    const id = (
      await api("POST", "/api/providers", {
        kind: "openai-compatible",
        label: "DraftEngine",
        models: ["local-a", "local-b"],
      })
    ).json().provider.id;
    const set = (model: string, limit: number) =>
      api("PATCH", `/api/providers/${id}`, { appAgents: { model, limit } });
    try {
      expect((await set("local-a", 7)).statusCode).toBe(400);
      expect((await set("missing", 1)).statusCode).toBe(400);
      expect((await set("local-a", 6)).json().provider.appAgentLimits).toEqual({ "local-a": 6 });
      expect((await set("local-b", 1)).json().provider.appAgentLimits).toEqual({
        "local-a": 6,
        "local-b": 1,
      });
      const providers = t.app.services.providers;
      await providers.sync();
      const model = providers.runtime.getModel("draftengine", "local-a");
      if (!model) throw new Error("missing model");
      expect(providers.appAgentLimit(model)).toBe(6);
      expect((await set("local-a", 0)).json().provider.appAgentLimits).toEqual({ "local-b": 1 });
      expect(providers.appAgentLimit(model)).toBe(0);
    } finally {
      await api("DELETE", `/api/providers/${id}`);
    }
  });

  it("validates crew edits", async () => {
    const res = await api("PUT", "/api/crew/captain", {
      manifestYaml: "name: x\nrole: y\nmodel: nope",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/model/);
  });

  it("lets every crew member follow the crew default model", async () => {
    // New crew start on the default; it resolves to the Settings model when they run.
    const made = await api("POST", "/api/crew", {
      slug: "spotter",
      name: "Spotter",
      role: "watches the horizon",
      persona: "# Lookout",
    });
    expect(made.statusCode).toBe(200);
    expect(made.json().crew.model).toBe("default");
    const own = await api("POST", "/api/crew", {
      slug: "rigger",
      name: "Rigger",
      role: "ropes",
      model: "faux/m",
      persona: "# Rigger",
    });
    expect(own.json().crew.model).toBe("faux/m");
    const moved = (await api("POST", "/api/crew/use-default-model")).json().changed as string[];
    expect(moved).toContain("rigger");
    expect(moved).not.toContain("spotter");
    expect((await api("GET", "/api/crew/rigger")).json().crew.manifestYaml).toMatch(
      /^model: default$/m,
    );
    expect((await api("POST", "/api/crew/use-default-model")).json().changed).toEqual([]);
    for (const slug of ["spotter", "rigger"]) await api("DELETE", `/api/crew/${slug}`);
  });

  it("streams a Bridge turn with recruiting, delegation, memory and usage", async () => {
    await api("PUT", "/api/settings", { defaultModel: "faux/m" });
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie: ownerCookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString())));
    const waitIdle = () =>
      new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          const last = events.filter((e) => e.type === "status").at(-1);
          if (last && last.type === "status" && !last.busy) {
            clearInterval(timer);
            resolve();
          }
        }, 20);
      });

    // Turn 1: the Captain recruits Galley and remembers a preference.
    t.faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("recruit_crew_member", {
          slug: "galley",
          name: "Galley",
          role: "meal planning",
          persona: "# Galley\nYou plan meals.",
        }),
        fauxToolCall("remember", { name: "diet", description: "vegetarian", body: "No meat." }),
      ]),
      fauxAssistantMessage("Galley is aboard, pending your review."),
    ]);
    ws.send(
      JSON.stringify({
        type: "send",
        conversationId: conv.id,
        text: "I need meal plans; I'm vegetarian",
      }),
    );
    await waitIdle();
    expect(events.some((e) => e.type === "crew_changed")).toBe(true);
    const galley = (await api("GET", "/api/crew/galley")).json().crew;
    expect(galley.status).toBe("pending_review");

    // Delegating to a crew member awaiting review fails inside the tool; approve and retry.
    expect((await api("POST", "/api/crew/galley/approve")).json().crew.status).toBe("active");
    events.length = 0;
    let captainContext = "";
    // Galley works in the background, so the replies go by who is asking, not in a fixed order.
    answerBy(t.faux, ({ who, last, all }) => {
      if (who === "Galley") return fauxAssistantMessage("Tuesday: lentil curry.");
      if (last.includes("Shipmate note")) {
        return fauxAssistantMessage("Galley suggests lentil curry.");
      }
      if (last.includes("What's for Tuesday?")) {
        captainContext = all;
        return fauxAssistantMessage([
          fauxText("Asking Galley."),
          fauxToolCall("delegate", { crew: "galley", task: "Plan Tuesday dinner, vegetarian" }),
        ]);
      }
      return fauxAssistantMessage("Galley is on it.");
    });
    ws.send(JSON.stringify({ type: "send", conversationId: conv.id, text: "What's for Tuesday?" }));
    await waitIdle();
    await tasksSettled(t.app, conv.id);
    ws.terminate();

    // The Captain sees who is aboard, on which model at what price, and to delegate by default.
    expect(captainContext).toMatch(
      /galley: Galley, meal planning \(model faux\/m \(crew default\), /,
    );
    expect(captainContext).toContain("## Coordinating");
    expect(captainContext).toContain("## Setting up crew");
    expect(captainContext).toContain("Then supervise");

    // The job runs as a background task: a card in the chat, then the task's states.
    const card = events.find((e) => e.type === "message" && e.message.meta?.taskStarted);
    expect(card?.type === "message" && card.message.meta?.taskStarted).toMatchObject({
      number: 1,
      crew: { slug: "galley" },
      from: { slug: "captain" },
      prompt: "Plan Tuesday dinner, vegetarian",
    });
    expect(events.flatMap((e) => (e.type === "task" ? [e.task.status] : [])).at(-1)).toBe("done");
    const deltas = events
      .filter((e) => e.type === "delta")
      .map((e) => (e.type === "delta" ? e.text : ""))
      .join("");
    expect(deltas).toContain("lentil curry");

    const messages = (await api("GET", `/api/conversations/${conv.id}/messages`)).json().messages;
    expect(
      messages.map(
        (m: { author: { kind: string; name: string }; content: string }) =>
          `${m.author.kind === "system" ? "Shipmate" : m.author.name}: ${m.content}`,
      ),
    ).toEqual([
      "Addison: I need meal plans; I'm vegetarian",
      "Skipper: Galley is aboard, pending your review.",
      "Addison: What's for Tuesday?",
      "Skipper: Asking Galley.",
      "Shipmate: Skipper gave Galley a task: Plan Tuesday dinner, vegetarian",
      "Skipper: Galley is on it.",
      "Galley: Tuesday: lentil curry.",
      "Skipper: Galley suggests lentil curry.",
    ]);

    const memory = (await api("GET", "/api/crew/captain/memory")).json();
    expect(memory.mine.map((m: { name: string }) => m.name)).toEqual(["diet"]);

    const usage = (await api("GET", "/api/usage?scope=all")).json();
    // Two for recruiting, then: hand over, "on it", Galley's work, and the Captain's report.
    expect(usage.totals.calls).toBe(6);
    expect(usage.byUser[0].displayName).toBe("Addison");
    expect(usage.byCrew.map((c: { slug: string }) => c.slug).sort()).toEqual(["captain", "galley"]);
    const conversations = (await api("GET", "/api/conversations")).json().conversations;
    expect(conversations[0].title).toBe("I need meal plans; I'm vegetarian");
  });

  it("lets a crew member on a task ask the Captain mid-task", async () => {
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie: ownerCookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString())));
    const idle = new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        const last = events.filter((e) => e.type === "status").at(-1);
        if (last && last.type === "status" && !last.busy) {
          clearInterval(timer);
          resolve();
        }
      }, 20);
    });

    answerBy(t.faux, ({ who, last, all }) => {
      if (who === "Galley") {
        return last.includes("Mild")
          ? fauxAssistantMessage("Friday: mild bean chili.")
          : fauxAssistantMessage([
              fauxToolCall("ask_captain", { question: "Friday is a party. Spicy or mild?" }),
            ]);
      }
      // The Captain answers in a one-off session of the task's own chat.
      if (all.includes("## Answering the crew")) {
        return fauxAssistantMessage("Mild; there are kids coming.");
      }
      if (last.includes("Shipmate note")) {
        return fauxAssistantMessage("Galley planned a mild chili.");
      }
      // A tool's result, which names the task: the hand-over worked.
      if (last.includes('"toolResult"')) return fauxAssistantMessage("Galley is planning it.");
      return fauxAssistantMessage([
        fauxToolCall("delegate", { crew: "galley", task: "Plan Friday" }),
      ]);
    });
    ws.send(JSON.stringify({ type: "send", conversationId: conv.id, text: "Plan Friday" }));
    await idle;
    await tasksSettled(t.app, conv.id);
    ws.terminate();

    const said = (list: Array<{ author: { kind: string; name: string }; content: string }>) =>
      list.map((m) => `${m.author.kind === "system" ? "Shipmate" : m.author.name}: ${m.content}`);
    const [task] = (await api("GET", `/api/tasks?conversationId=${conv.id}`)).json().tasks;
    const handoffs = events.flatMap((e) =>
      e.type === "handoff" ? [`${e.from.slug}>${e.to.slug} in ${e.conversationId}`] : [],
    );
    expect(handoffs).toEqual([`galley>captain in ${task.conversationId}`]);
    // The question and its answer stay in the task's chat; the main chat gets the result.
    const inTask = (await api("GET", `/api/conversations/${task.conversationId}/messages`)).json()
      .messages;
    expect(said(inTask).slice(1)).toEqual([
      "Skipper: Mild; there are kids coming.",
      "Galley: Friday: mild bean chili.",
    ]);
    const messages = (await api("GET", `/api/conversations/${conv.id}/messages`)).json().messages;
    expect(said(messages)).toEqual([
      "Addison: Plan Friday",
      "Shipmate: Skipper gave Galley a task: Plan Friday",
      "Skipper: Galley is planning it.",
      "Galley: Friday: mild bean chili.",
      "Skipper: Galley planned a mild chili.",
    ]);
  });

  it("runs helper agents side by side for a crew member that has them", async () => {
    const yaml = (await api("GET", "/api/crew/galley")).json().crew.manifestYaml as string;
    const on = await api("PUT", "/api/crew/galley", {
      manifestYaml: yaml.replace(/^helpers: false$/m, "helpers: true"),
    });
    expect(on.statusCode).toBe(200);
    const conv = (
      await api("POST", "/api/conversations", { kind: "direct", crewSlug: "galley" })
    ).json().conversation;
    const before = (await api("GET", "/api/usage?scope=all")).json().totals.calls as number;
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie: ownerCookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString())));
    const idle = new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        const last = events.filter((e) => e.type === "status").at(-1);
        if (last && last.type === "status" && !last.busy) {
          clearInterval(timer);
          resolve();
        }
      }, 20);
    });

    t.faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("helper", { task: "Find a soup" }),
        fauxToolCall("helper", { task: "Find a salad" }),
      ]),
      fauxAssistantMessage("Found one."),
      fauxAssistantMessage("Found another."),
      fauxAssistantMessage("Soup and salad it is."),
    ]);
    ws.send(JSON.stringify({ type: "send", conversationId: conv.id, text: "Plan lunch" }));
    await idle;
    ws.terminate();

    expect(events.find((e) => e.type === "error")).toBeUndefined();
    const helperChips = events.filter(
      (e) => e.type === "tool" && e.phase === "end" && e.toolName === "helper" && !e.isError,
    );
    expect(helperChips).toHaveLength(2);
    // Helpers report to the crew member; only its own reply lands in the conversation.
    const messages = (await api("GET", `/api/conversations/${conv.id}/messages`)).json().messages;
    expect(messages.map((m: { content: string }) => m.content)).toEqual([
      "Plan lunch",
      "Soup and salad it is.",
    ]);
    // Every helper call is metered to the crew member.
    const usage = (await api("GET", "/api/usage?scope=all")).json();
    expect(usage.totals.calls - before).toBe(4);
    await api("PUT", "/api/crew/galley", { manifestYaml: yaml });
    await api("DELETE", `/api/conversations/${conv.id}`);
  });

  it("keeps direct chats separate unless reuse is requested and resets only the open chat", async () => {
    const target = { kind: "direct", crewSlug: "galley" };
    const first = (await api("POST", "/api/conversations", target)).json().conversation;
    const again = (await api("POST", "/api/conversations", { ...target, reuse: true })).json()
      .conversation;
    expect(again.id).toBe(first.id);

    const ws = await t.app.injectWS("/api/ws", { headers: { cookie: ownerCookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString())));
    const idleAfter = (count: number) =>
      new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          const done = events.filter((e) => e.type === "status" && !e.busy).length;
          if (done >= count) {
            clearInterval(timer);
            resolve();
          }
        }, 20);
      });
    t.faux.setResponses([fauxAssistantMessage("Soup tonight.")]);
    ws.send(JSON.stringify({ type: "send", conversationId: first.id, text: "Dinner?" }));
    await idleAfter(1);

    const list = (await api("GET", "/api/conversations")).json().conversations;
    expect(list.find((c: { id: string }) => c.id === first.id).preview).toBe("Soup tonight.");

    // New chat with the same agent must start empty, including the model's input.
    const other = (await api("POST", "/api/conversations", { ...target, reuse: false })).json()
      .conversation;
    expect(other.id).not.toBe(first.id);
    const history = async (id: string) =>
      (await api("GET", `/api/conversations/${id}/messages`)).json().messages;
    expect(await history(other.id)).toEqual([]);
    let prompt = "";
    answerBy(
      t.faux,
      ({ all }) => {
        prompt = all;
        return fauxAssistantMessage("Pancakes.");
      },
      1,
    );
    ws.send(JSON.stringify({ type: "send", conversationId: other.id, text: "Breakfast?" }));
    await idleAfter(2);
    expect(prompt).toContain("Breakfast?");
    expect(prompt).not.toContain("Soup tonight.");

    const reset = await api("POST", `/api/conversations/${first.id}/reset`);
    expect(reset.statusCode).toBe(200);
    expect(reset.json().message).toMatchObject({
      role: "system",
      content: "Fresh start. Galley won't remember the messages above.",
      meta: { sessionReset: true },
    });
    expect(events.some((e) => e.type === "message" && e.message.meta?.sessionReset)).toBe(true);

    // The next turn starts a new session; the messages before the reset stay.
    t.faux.setResponses([fauxAssistantMessage("Hello again.")]);
    ws.send(JSON.stringify({ type: "send", conversationId: first.id, text: "Hi" }));
    await idleAfter(3);
    ws.terminate();
    const messages = await history(first.id);
    expect(messages.map((m: { content: string }) => m.content)).toEqual([
      "Dinner?",
      "Soup tonight.",
      "Fresh start. Galley won't remember the messages above.",
      "Hi",
      "Hello again.",
    ]);
    expect((await history(other.id)).map((m: { content: string }) => m.content)).toEqual([
      "Breakfast?",
      "Pancakes.",
    ]);
    await api("DELETE", `/api/conversations/${other.id}`);
    const after = (await api("GET", "/api/conversations")).json().conversations;
    expect(after.find((c: { id: string }) => c.id === first.id).preview).toBe("Hello again.");
  });

  it("blocks sending once a monthly cap is reached", async () => {
    const users = (await api("GET", "/api/users")).json().users;
    const owner = users.find((u: { role: string }) => u.role === "owner");
    await api("PATCH", `/api/users/${owner.id}`, { monthlyCapCents: 0 });
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie: ownerCookie } });
    const error = new Promise<ServerEvent>((resolve) =>
      ws.on("message", (raw: Buffer) => {
        const e = JSON.parse(raw.toString()) as ServerEvent;
        if (e.type === "error") resolve(e);
      }),
    );
    ws.send(JSON.stringify({ type: "send", conversationId: conv.id, text: "hi" }));
    expect(await error).toMatchObject({ message: expect.stringMatching(/monthly usage cap/) });
    ws.terminate();
  });
});

import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxText } from "@earendil-works/pi-ai";
import type { MessageDto, ServerEvent } from "@shipmate/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ModelError } from "./model-errors.js";
import {
  isClaudeLimitReply,
  limitHitOf,
  ModelLimits,
  modelChain,
  resetOf,
  UsageLimitError,
  waitLabel,
} from "./model-fallback.js";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

const db = TEST_DATABASE_URL;
const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);

describe("which errors are usage or rate limits", () => {
  it("knows each engine's way of saying the plan is used up", () => {
    for (const text of [
      "Claude AI usage limit reached|1765220400",
      "You've hit your limit · resets 7pm (America/Chicago)",
      "You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at 3:05 PM.",
      "You have hit your ChatGPT usage limit (plus plan). Try again in ~158 min.",
      "429 You exceeded your current quota, please check your plan and billing details.",
      "[API Error: Quota exceeded for quota metric 'Gemini 2.5 Pro Requests' (RESOURCE_EXHAUSTED)]",
      "TerminalQuotaError: You have exhausted your daily quota",
      "Your credit balance is too low to access the Anthropic API.",
      "OpenRouter API error (402): This request requires more credits",
    ]) {
      expect(limitHitOf(new Error(text), NOW)?.kind, text).toBe("usage");
    }
  });

  it("knows a rate limit that outlasted the retries", () => {
    expect(limitHitOf(new Error("429 Too Many Requests"), NOW)).toEqual({
      kind: "rate",
      until: NOW + 2 * 60_000,
    });
    // A friendly message keeps the provider's words as its detail.
    const friendly = new ModelError("OpenAI is busy right now…", "rate_limit_exceeded");
    expect(limitHitOf(friendly, NOW)?.kind).toBe("rate");
  });

  it("leaves other failures alone", () => {
    for (const text of [
      "401 Incorrect API key provided",
      "the Codex CLI returned an error",
      "Codex CLI is not signed in",
      "This chat is too long for Strata (it holds about 32K tokens). Rate limit tips: …",
      "503 Service Unavailable",
    ]) {
      expect(limitHitOf(new Error(text), NOW), text).toBeUndefined();
    }
    expect(limitHitOf("plain string", NOW)).toBeUndefined();
  });

  it("uses the reset time the message or engine gives", () => {
    expect(resetOf("Claude AI usage limit reached|1765220400")).toBe(1765220400 * 1000);
    expect(resetOf("Try again in ~158 min.", NOW)).toBe(NOW + 158 * 60_000);
    expect(resetOf("resets in about 3 hours", NOW)).toBe(NOW + 3 * 3_600_000);
    expect(limitHitOf(new UsageLimitError("x", NOW + 5_000), NOW)).toEqual({
      kind: "usage",
      until: NOW + 5_000,
    });
    // No time given: an hour for a usage limit.
    expect(limitHitOf(new Error("usage limit reached"), NOW)?.until).toBe(NOW + 3_600_000);
  });

  it("tells Claude Code's limit reply from a real one", () => {
    expect(isClaudeLimitReply("Claude AI usage limit reached|1765220400")).toBe(true);
    expect(isClaudeLimitReply("You’ve hit your limit · resets 7pm")).toBe(true);
    expect(isClaudeLimitReply("Here is what I found about usage limits: …")).toBe(false);
  });

  it("forgets a limit once it resets", () => {
    let now = NOW;
    const limits = new ModelLimits(() => now);
    limits.mark("claude-code/opus", { kind: "usage", until: NOW + 1000 });
    expect(limits.limited("claude-code/opus")).toBeTruthy();
    now += 1000;
    expect(limits.limited("claude-code/opus")).toBeUndefined();
  });

  it("orders the models: own first, then its backups or the crew default's", () => {
    expect(
      modelChain({
        primary: "claude-code/opus",
        own: ["codex/gpt-6.2-sol", "default", "claude-code/opus"],
        crewDefault: ["openai/x"],
        defaultModel: "openrouter/a/b",
      }),
    ).toEqual(["claude-code/opus", "codex/gpt-6.2-sol", "openrouter/a/b"]);
    expect(
      modelChain({
        primary: "faux/m",
        own: [],
        crewDefault: ["faux/eyes"],
        defaultModel: "faux/m",
      }),
    ).toEqual(["faux/m", "faux/eyes"]);
    expect(waitLabel(NOW + 3 * 3_600_000, NOW)).toBe("about 3 hours");
  });
});

/** A stand-in `claude` that is always at the plan's limit, the way Claude Code says it. */
const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }
if (args[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (prompt += c));
process.stdin.on("end", () => {
  if (process.env.FAKE_CLAUDE_LOG) fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ prompt }) + "\\n");
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
  const reset = Math.floor(Date.now() / 1000) + 3 * 3600;
  const said = "Claude AI usage limit reached|" + reset;
  out({ type: "system", subtype: "init", session_id: "s1", model: "claude-fake", tools: [], apiKeySource: "none" });
  out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: reset, rateLimitType: "five_hour" } });
  out({ type: "assistant", session_id: "s1", message: { id: "m1", model: "<synthetic>", content: [{ type: "text", text: said }] } });
  out({ type: "result", subtype: "success", is_error: true, result: said, session_id: "s1", total_cost_usd: 0, usage: {} });
});
`;

describe.skipIf(!db)("backup models", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let cookie = "";
  const dir = mkdtempSync(join(tmpdir(), "shipmate-backup-"));
  const fakeBin = join(dir, "claude");
  const log = join(dir, "claude.log");
  writeFileSync(fakeBin, FAKE_CLAUDE);
  chmodSync(fakeBin, 0o755);
  /** Which faux model each call went to. */
  const asked: string[] = [];
  /** The newest message each call saw. */
  const seen: string[] = [];

  const api = (method: "GET" | "POST" | "PUT", url: string, body?: unknown) =>
    t.app.inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as object } : {}),
      headers: { cookie },
    });
  const until = async (ok: () => boolean, ms = 10_000) => {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const turn = async (conversationId: string, text: string) => {
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString()) as ServerEvent));
    ws.send(JSON.stringify({ type: "send", conversationId, text }));
    await until(() => events.some((e) => e.type === "status" && !e.busy));
    ws.terminate();
    return events;
  };
  const chat = async (id: string) =>
    (await api("GET", `/api/conversations/${id}/messages`)).json().messages as MessageDto[];
  /** faux/m is at its plan's limit; every other model answers. */
  const script = () =>
    t.faux.setResponses(
      Array.from({ length: 20 }, () => (context: { messages: unknown[] }, _o, _s, model) => {
        asked.push(model.id);
        seen.push(JSON.stringify(context.messages.at(-1) ?? ""));
        return model.id === "m"
          ? fauxAssistantMessage([], {
              stopReason: "error",
              errorMessage: "You have hit your usage limit. Try again in ~90 min.",
            })
          : fauxAssistantMessage([fauxText(`Answered on ${model.id}`)]);
      }),
    );

  beforeAll(async () => {
    process.env.SHIPMATE_CLAUDE_BIN = fakeBin;
    process.env.FAKE_CLAUDE_LOG = log;
    t = await testApp(db as string);
    const setup = await api("POST", "/api/setup", {
      email: "owner@example.com",
      displayName: "Addison",
      password: "correct horse",
    });
    cookie = String(setup.headers["set-cookie"]).split(";")[0] ?? "";
    await api("PUT", "/api/settings", { defaultModel: "faux/m" });
  });
  afterAll(async () => {
    delete process.env.SHIPMATE_CLAUDE_BIN;
    delete process.env.FAKE_CLAUDE_LOG;
    await t?.app.close();
  });

  it("saves the crew default's backups in order, without the default itself", async () => {
    const res = await api("PUT", "/api/settings", {
      backupModels: ["faux/eyes", "faux/m", "faux/text-only"],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().backupModels).toEqual(["faux/eyes", "faux/text-only"]);
    expect((await api("PUT", "/api/settings", { backupModels: ["nope"] })).statusCode).toBe(400);
  });

  it("answers on the backup when the model hits its usage limit, says so once, then skips it", async () => {
    await api("PUT", "/api/settings", { backupModels: ["faux/eyes"] });
    script();
    const conv = (await api("POST", "/api/conversations", { kind: "bridge" })).json().conversation;
    const first = await turn(conv.id, "Plan dinner");
    expect(first.find((e) => e.type === "error")).toBeUndefined();
    expect(asked).toEqual(["m", "eyes"]);
    let messages = await chat(conv.id);
    const note = messages.find((m) => m.role === "system");
    expect(note?.content).toBe("faux/m hit its usage limit, so faux/eyes is answering instead.");
    expect(note?.meta).toMatchObject({ modelSwitch: { from: "faux/m", to: "faux/eyes" } });
    expect(messages.at(-1)).toMatchObject({ role: "assistant", content: "Answered on eyes" });

    // The next message goes straight to the backup, with no second note.
    asked.length = 0;
    await turn(conv.id, "And lunch?");
    expect(asked).toEqual(["eyes"]);
    messages = await chat(conv.id);
    expect(messages.filter((m) => m.role === "system")).toHaveLength(1);
    expect(messages.at(-1)?.content).toBe("Answered on eyes");
  });

  it("goes back to the model once its limit resets", async () => {
    t.app.services.bridge.limits.clear("faux/m");
    t.faux.setResponses([fauxAssistantMessage([fauxText("Back on m")])]);
    const conv = (await api("POST", "/api/conversations", { kind: "bridge" })).json().conversation;
    await turn(conv.id, "Hi");
    expect((await chat(conv.id)).at(-1)?.content).toBe("Back on m");
  });

  it("plans and reviews on a local backup in a Pi session opened on a cloud model", async () => {
    const { providers, bridge } = t.app.services;
    const local = fauxProvider({ provider: "local", models: [{ id: "small" }, { id: "judge" }] });
    const available = await providers.available();
    providers.runtime.registerNativeProvider(local.provider);
    const models = vi
      .spyOn(providers, "available")
      .mockResolvedValue([...available, ...local.models]);
    const hosted = vi.spyOn(providers, "isSelfHosted").mockImplementation((p) => p === "local");
    bridge.limits.clear("faux/m");
    try {
      const settings = {
        backupModels: ["local/small"],
        localReasoning: "thorough",
        localReviewer: "local/judge",
      };
      expect((await api("PUT", "/api/settings", settings)).json()).toMatchObject(settings);
      const conv = (await api("POST", "/api/conversations", {})).json().conversation;
      t.faux.setResponses([
        fauxAssistantMessage([], {
          stopReason: "error",
          errorMessage: "You have hit your usage limit.",
        }),
        fauxAssistantMessage("Primary restored"),
      ]);
      let prompt = "";
      const calls: string[] = [];
      local.setResponses([
        fauxAssistantMessage(
          JSON.stringify({
            steps: [
              { task: "Locate the manual", check: "Correct revision" },
              { task: "Check the table", check: "Correct units" },
            ],
          }),
        ),
        (ctx, _opts, _state, model) => {
          prompt = JSON.stringify(ctx);
          calls.push(model.id);
          return fauxAssistantMessage("The result is 50 V.");
        },
        (_ctx, _opts, _state, model) => {
          calls.push(model.id);
          return fauxAssistantMessage("NO. The reference says 5 V.");
        },
        (_ctx, _opts, _state, model) => {
          calls.push(model.id);
          return fauxAssistantMessage("The reference says 5 V.");
        },
        (_ctx, _opts, _state, model) => {
          calls.push(model.id);
          return fauxAssistantMessage("YES");
        },
      ]);
      await turn(conv.id, "Verify the reading against the 5 V reference.");
      expect(prompt).toContain("Locate the manual");
      expect(calls).toEqual(["small", "judge", "small", "judge"]);
      expect((await chat(conv.id)).at(-1)?.content).toContain("The reference says 5 V.");

      bridge.limits.clear("faux/m");
      await turn(conv.id, "Verify again");
      expect((await chat(conv.id)).at(-1)?.content).toBe("Primary restored");
      expect(local.state.callCount).toBe(5);
    } finally {
      bridge.limits.clear("faux/m");
      await api("PUT", "/api/settings", {
        backupModels: [],
        localReasoning: "auto",
        localReviewer: "",
      });
      hosted.mockRestore();
      models.mockRestore();
      providers.runtime.unregisterProvider("local");
    }
  });

  it("fails as before when every model is at its limit", async () => {
    await api("PUT", "/api/settings", { backupModels: [] });
    t.app.services.bridge.limits.clear("faux/m");
    script();
    asked.length = 0;
    const conv = (await api("POST", "/api/conversations", { kind: "bridge" })).json().conversation;
    const events = await turn(conv.id, "Hi");
    expect(asked).toEqual(["m"]);
    expect(events.some((e) => e.type === "error")).toBe(true);
  });

  it("moves a Claude Code agent to a backup on another engine, with the chat so far", async () => {
    t.app.services.bridge.limits.clear("faux/m");
    const created = await api("POST", "/api/crew", {
      slug: "scribe",
      manifestYaml:
        "name: Scribe\nrole: writing\nmodel: claude-code/sonnet\nbackend: claude-code-cli\nbackupModels: [faux/eyes]\n",
      persona: "# Scribe\nYou write things down.",
    });
    expect(created.statusCode).toBe(200);
    const conv = (
      await api("POST", "/api/conversations", { kind: "direct", crewSlug: "scribe" })
    ).json().conversation;
    script();
    asked.length = 0;
    seen.length = 0;
    const events = await turn(conv.id, "Write a haiku about boats");
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    // Claude Code was asked first and said it is at the limit.
    expect(readFileSync(log, "utf8")).toContain("Write a haiku about boats");
    expect(asked).toEqual(["eyes"]);
    expect(seen[0]).toContain("stand-in");
    expect(seen[0]).toContain("Write a haiku about boats");
    const messages = await chat(conv.id);
    // Claude Code's limit words are not kept as a reply.
    expect(messages.some((m) => m.content.includes("usage limit reached|"))).toBe(false);
    const note = messages.find((m) => m.role === "system");
    expect(note?.content).toBe(
      "sonnet (Claude plan) hit its usage limit, so faux/eyes is answering instead.",
    );
    expect(messages.at(-1)?.content).toBe("Answered on eyes");
    // Claude reported when its limit resets; it stays skipped until then.
    const until = t.app.services.bridge.limits.limited("claude-code/sonnet")?.until ?? 0;
    expect(Math.abs(until - (Date.now() + 3 * 3_600_000))).toBeLessThan(60_000);
  });
});

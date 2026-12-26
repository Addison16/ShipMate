import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ServerEvent } from "@shipmate/core";
import { users } from "@shipmate/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

const db = TEST_DATABASE_URL;

describe.skipIf(!db)("crew keep working when the page closes", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let cookie = "";
  const api = (method: "GET" | "POST" | "PUT", url: string, body?: unknown) =>
    t.app.inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as object } : {}),
      headers: { cookie },
    });

  beforeAll(async () => {
    t = await testApp(db as string);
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

  const connect = async () => {
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString())));
    const next = async <K extends ServerEvent["type"]>(type: K) => {
      for (let i = 0; i < 200; i++) {
        const e = events.find((x) => x.type === type);
        if (e) return e as Extract<ServerEvent, { type: K }>;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`no ${type} event`);
    };
    return { ws, events, next };
  };

  it("keeps a turn going after the page closes, and a page that comes back catches up", async () => {
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    t.faux.setResponses([
      fauxAssistantMessage([
        fauxText("Checking the pantry."),
        fauxToolCall("remember", { name: "diet", description: "vegetarian", body: "No meat." }),
      ]),
      async () => {
        await gate;
        return fauxAssistantMessage("Lentil curry on Tuesday.");
      },
    ]);

    const first = await connect();
    first.ws.send(JSON.stringify({ type: "send", conversationId: conv.id, text: "Dinner?" }));
    await first.next("stream_start");
    // The phone closes the page while the Captain is still working.
    first.ws.terminate();
    for (let i = 0; i < 200 && t.faux.getPendingResponseCount() > 1; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }

    // Opened again mid-turn: the reply so far and its tool show, and the crew are still busy.
    const second = await connect();
    second.ws.send(JSON.stringify({ type: "watch", conversationId: conv.id }));
    const live = await second.next("live");
    expect(live.busy).toBe(true);
    expect(live.items).toHaveLength(1);
    expect(live.items[0]).toMatchObject({
      kind: "stream",
      crew: { name: "Captain" },
      text: expect.stringContaining("Checking the pantry."),
      startedAt: expect.any(Number),
      progress: expect.objectContaining({ memory: true }),
      tools: [{ name: "remember", running: false, summary: "" }],
    });

    expect(JSON.stringify(live.items)).not.toContain("vegetarian");

    // The turn finishes while it is open, and the full reply is saved either way.
    release();
    await second.next("message");
    for (let i = 0; i < 200; i++) {
      if (second.events.some((e) => e.type === "status" && !e.busy)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    second.ws.terminate();
    const messages = (await api("GET", `/api/conversations/${conv.id}/messages`)).json().messages;
    expect(messages.map((m: { content: string }) => m.content)).toEqual([
      "Dinner?",
      "Checking the pantry.\n\nLentil curry on Tuesday.",
    ]);

    // Nothing is left running, so a later page sees an idle chat.
    const third = await connect();
    third.ws.send(JSON.stringify({ type: "watch", conversationId: conv.id }));
    expect(await third.next("live")).toMatchObject({ busy: false, items: [] });
    third.ws.terminate();
  });

  it("saves why a turn failed while the page was closed, so it shows on return", async () => {
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    t.faux.setResponses([
      async () => {
        await gate;
        return fauxAssistantMessage([], {
          stopReason: "error",
          errorMessage: "400 invalid request: the model refused the tools",
        });
      },
    ]);
    const first = await connect();
    first.ws.send(JSON.stringify({ type: "send", conversationId: conv.id, text: "Plan it" }));
    await first.next("stream_start");
    first.ws.terminate();
    release();
    let messages: { content: string; meta: Record<string, unknown> | null }[] = [];
    for (let i = 0; i < 200; i++) {
      messages = (await api("GET", `/api/conversations/${conv.id}/messages`)).json().messages;
      if (messages.length > 1) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(messages).toHaveLength(2);
    expect(messages[1]?.content).toMatch(/^Captain stopped before finishing: /);
    expect(messages[1]?.meta).toMatchObject({ turnError: true });
    // The note is saved a moment before the turn is marked over, so wait for that too.
    let started: Date | null = null;
    for (let i = 0; i < 200; i++) {
      const [row] = await t.app.db.execute<{ turn_started_at: Date | null }>(
        sql`select turn_started_at from conversations where id = ${conv.id}`,
      );
      started = row?.turn_started_at ?? null;
      if (!started) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(started).toBeNull();
  });

  it("leaves a note in chats whose reply a restart cut off", async () => {
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    await t.app.db.execute(
      sql`update conversations set turn_started_at = now() where id = ${conv.id}`,
    );
    expect(await t.app.services.bridge.recover()).toBe(1);
    const messages = (await api("GET", `/api/conversations/${conv.id}/messages`)).json().messages;
    expect(messages.at(-1)).toMatchObject({
      content: expect.stringContaining("Shipmate restarted while Captain was working"),
      meta: { turnError: true, restarted: true },
    });
    // Only once: the mark is cleared.
    expect(await t.app.services.bridge.recover()).toBe(0);
  });

  /** A chat whose reply to "Plan the week" was cut off by a stop, as the database is left. */
  const cutOff = async () => {
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    const [me] = await t.app.db.execute<{ id: string }>(sql`select id from users limit 1`);
    await t.app.db.execute(
      sql`update conversations set turn_started_at = now() - interval '1 second' where id = ${conv.id}`,
    );
    await t.app.db.execute(
      sql`insert into messages (conversation_id, role, content, user_id)
          values (${conv.id}, 'user', 'Plan the week', ${me?.id})`,
    );
    return conv as { id: string };
  };
  const settled = async (id: string, count: number) => {
    let messages: { content: string; meta: Record<string, unknown> | null }[] = [];
    for (let i = 0; i < 200; i++) {
      messages = (await api("GET", `/api/conversations/${id}/messages`)).json().messages;
      const [row] = await t.app.db.execute<{ turn_started_at: Date | null }>(
        sql`select turn_started_at from conversations where id = ${id}`,
      );
      if (messages.length >= count && !row?.turn_started_at) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    return messages;
  };

  it("picks a cut-off reply back up after a restart, and says why it stopped", async () => {
    const conv = await cutOff();
    const prompts: string[] = [];
    t.faux.setResponses([
      (context: { messages: unknown[] }) => {
        prompts.push(JSON.stringify(context.messages.at(-1)));
        return fauxAssistantMessage("Monday: tacos.");
      },
    ]);
    expect(await t.app.services.bridge.recover({ kind: "unexpected" })).toBe(1);
    const messages = await settled(conv.id, 3);
    expect(messages.map((m) => m.content)).toEqual([
      "Plan the week",
      "Shipmate stopped unexpectedly while Captain was working, so the reply was cut off. Captain is picking it back up.",
      "Monday: tacos.",
    ]);
    expect(messages[1]?.meta).toMatchObject({
      restarted: true,
      resumed: true,
      detail: expect.stringContaining("out of memory"),
    });
    expect(messages[1]?.meta?.turnError).toBeUndefined();
    // The crew member is told what happened and what was asked.
    expect(prompts[0]).toContain("Shipmate restarted while you were answering");
    expect(prompts[0]).toContain("Plan the week");
  });

  it("does not restart a direction as a separate request", async () => {
    const conv = await cutOff();
    await t.app.db.execute(
      sql`update messages set meta = '{"steerStreamId":"interrupted"}' where conversation_id = ${conv.id}`,
    );
    expect(await t.app.services.bridge.recover()).toBe(1);
    expect((await settled(conv.id, 2)).at(-1)?.meta).toMatchObject({
      restarted: true,
      turnError: true,
    });
  });

  it("does not pick the same reply up twice, so a crash can't repeat forever", async () => {
    const conv = await cutOff();
    // The first stop: picked back up, and that second try is cut off too.
    t.faux.setResponses([fauxAssistantMessage("(cut off)")]);
    await t.app.services.bridge.recover({ kind: "clean" });
    await settled(conv.id, 3);
    await t.app.db.execute(sql`delete from messages where content = '(cut off)'`);
    await t.app.db.execute(
      sql`update conversations set turn_started_at = now() where id = ${conv.id}`,
    );
    const calls = t.faux.getPendingResponseCount();
    expect(await t.app.services.bridge.recover({ kind: "unexpected", detail: "Error: boom" })).toBe(
      1,
    );
    const messages = await settled(conv.id, 3);
    expect(messages.at(-1)).toMatchObject({
      content:
        "Shipmate stopped unexpectedly while Captain was working, so that reply was lost. Send your message again to carry on.",
      meta: { turnError: true, restarted: true, detail: expect.stringContaining("Error: boom") },
    });
    expect(messages[1]?.content).toMatch(/^Shipmate was restarted while Captain/);
    expect(t.faux.getPendingResponseCount()).toBe(calls);
  });

  it("does not pick replies back up after a backup is restored", async () => {
    const conv = await cutOff();
    await t.app.services.bridge.recover({ kind: "restored" });
    const messages = await settled(conv.id, 2);
    expect(messages).toHaveLength(2);
    expect(messages[1]?.meta).toMatchObject({ turnError: true });
  });
});

describe.skipIf(!db)("a clean stop mid-reply", () => {
  it("keeps the turn marked, so the next start picks it up instead of calling it failed", async () => {
    const t = await testApp(db as string);
    try {
      const res = await t.app.inject({
        method: "POST",
        url: "/api/setup",
        payload: { email: "o@example.com", displayName: "Addison", password: "correct horse" },
      });
      const cookie = String(res.headers["set-cookie"]).split(";")[0] ?? "";
      const api = (method: "POST" | "PUT", url: string, body: unknown) =>
        t.app.inject({ method, url, payload: body as object, headers: { cookie } });
      await api("PUT", "/api/settings", { defaultModel: "faux/m" });
      const conv = (await api("POST", "/api/conversations", {})).json().conversation;
      let started!: () => void;
      const running = new Promise<void>((r) => {
        started = r;
      });
      let stop!: () => void;
      const stopped = new Promise<void>((r) => {
        stop = r;
      });
      // The model call fails as the server goes down under it.
      t.faux.setResponses([
        async () => {
          started();
          await stopped;
          return fauxAssistantMessage([], { stopReason: "error", errorMessage: "terminated" });
        },
      ]);
      const [row] = await t.app.db.select().from(users).limit(1);
      if (!row) throw new Error("no owner");
      const turn = t.app.services.bridge.send(row, conv.id, "Plan the week");
      await running;
      await t.app.services.bridge.close();
      stop();
      await turn;
      const [mark] = await t.app.db.execute<{ turn_started_at: Date | null }>(
        sql`select turn_started_at from conversations where id = ${conv.id}`,
      );
      expect(mark?.turn_started_at).not.toBeNull();
      const notes = await t.app.db.execute<{ content: string }>(
        sql`select content from messages where conversation_id = ${conv.id} and role = 'system'`,
      );
      expect(notes).toHaveLength(0);
    } finally {
      await t.app.close();
    }
  });
});

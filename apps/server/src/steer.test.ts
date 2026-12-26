import {
  fauxToolCall,
  getCurrentTools,
  fauxAssistantMessage as reply,
} from "@earendil-works/pi-ai";
import type { ServerEvent } from "@shipmate/core";
import { users } from "@shipmate/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { UserRow } from "./auth.js";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const db = TEST_DATABASE_URL;
describe.skipIf(!db)("steering a live reply", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let owner: UserRow;
  let cookie = "";
  const api = (method: "POST" | "PUT", url: string, payload: object, session = cookie) =>
    t.app.inject({ method, url, payload, headers: { cookie: session } });
  const create = async () =>
    (await api("POST", "/api/conversations", {})).json().conversation.id as string;
  const steer = (id: string, streamId: string, text: string, who = cookie) =>
    api("POST", `/api/conversations/${id}/steer`, { streamId, text }, who);

  beforeAll(async () => {
    t = await testApp(db as string);
    const setup = await api("POST", "/api/setup", {
      email: "owner@example.com",
      displayName: "Owner",
      password: "correct horse",
    });
    cookie = String(setup.headers["set-cookie"]).split(";")[0] ?? "";
    const [user] = await t.app.db.select().from(users);
    if (!user) throw new Error("missing owner");
    owner = user;
    await api("PUT", "/api/settings", { defaultModel: "faux/m" });
    vi.spyOn(t.app.services.providers, "isSelfHosted").mockImplementation((p) => p === "faux");
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await t?.app.close();
  });

  it("delivers a correction before the next tool step, with one busy period and no stale replay", async () => {
    const id = await create();
    const bridge = t.app.services.bridge;
    const events: ServerEvent[] = [];
    const stop = bridge.connect(owner.id, (event) => events.push(event));
    const ready = latch();
    const gate = latch();
    const update = "Use the weather tool for Denver instead.";
    let second = "";
    let nextTools: string[] = [];
    t.faux.setResponses([
      async () => {
        ready.resolve();
        await gate.promise;
        return reply(fauxToolCall("list_documents", {}));
      },
      (ctx) => {
        second = JSON.stringify(ctx.messages.filter((m) => m.role === "user"));
        nextTools = getCurrentTools(ctx.messages).map((tool) => tool.name);
        return reply("Changed to Denver.");
      },
    ]);
    const turn = bridge.send(owner, id, "Tell me about Seattle.");
    let sid = "";
    try {
      await ready.promise;
      const live = await bridge.live(owner, id);
      const stream = live.items.find((it) => it.kind === "stream");
      if (!stream) throw new Error("no active stream");
      sid = stream.streamId;
      expect(stream.progress?.steerUserId).toBe(owner.id);
      expect((await steer(id, sid, "    ")).statusCode).toBe(400);
      expect((await steer(id, sid, "/new")).statusCode).toBe(400);
      expect((await steer(id, crypto.randomUUID(), "stale")).statusCode).toBe(409);
      expect((await steer(await create(), sid, "other chat")).statusCode).toBe(409);
      const res = await steer(id, sid, update);
      expect(res.statusCode).toBe(200);
      expect(res.json().message).toMatchObject({ content: update, meta: { steerStreamId: sid } });
      expect(bridge.isBusy(id)).toBe(true);
    } finally {
      gate.resolve();
      await turn;
      stop();
    }
    expect(second).toContain("Tell me about Seattle.");
    expect(second.split(update)).toHaveLength(2);
    expect(second).not.toContain("stale");
    expect(nextTools).toContain("get_weather");
    expect(events.filter((e) => e.type === "status").map((e) => e.busy)).toEqual([true, false]);
    expect(
      (await bridge.messages(owner, id)).filter((m) => m.role !== "system").map((m) => m.content),
    ).toEqual(["Tell me about Seattle.", update, "Changed to Denver."]);
    expect((await steer(id, sid, "too late")).statusCode).toBe(409);
  });

  it("does not let another member steer the writer's turn or carry an aborted update into the next reply", async () => {
    const id = await create();
    const bridge = t.app.services.bridge;
    const login = { email: "member@example.com", password: "password1" };
    const member = await api("POST", "/api/users", {
      ...login,
      displayName: "Member",
      role: "member",
    });
    const other =
      String((await api("POST", "/api/auth/login", login, "")).headers["set-cookie"]).split(
        ";",
      )[0] ?? "";
    await api("PUT", `/api/conversations/${id}/people`, { userIds: [member.json().user.id] });
    const ready = latch();
    const gate = latch();
    const aborted = latch();
    t.faux.setResponses([
      async (_, opts) => {
        opts?.signal?.addEventListener("abort", () => aborted.resolve(), { once: true });
        ready.resolve();
        await gate.promise;
        return reply("first");
      },
    ]);
    const turn = bridge.send(owner, id, "Hello");
    try {
      await ready.promise;
      const stream = (await bridge.live(owner, id)).items.find((it) => it.kind === "stream");
      if (!stream) throw new Error("no active stream");
      expect((await steer(id, stream.streamId, "wrong user", other)).statusCode).toBe(403);
      expect((await steer(id, stream.streamId, "pending direction")).statusCode).toBe(200);
      const abort = bridge.abort(owner, id);
      await aborted.promise;
      expect((await steer(id, stream.streamId, "too late")).statusCode).toBe(409);
      gate.resolve();
      await abort;
    } finally {
      gate.resolve();
      await turn;
    }
    let seen = "";
    t.faux.setResponses([
      (ctx) => {
        seen = JSON.stringify(ctx.messages);
        return reply("ok");
      },
    ]);
    await bridge.send(owner, id, "Next question");
    expect(seen).not.toContain("wrong user");
    expect(seen).not.toContain("pending direction");
  });
});

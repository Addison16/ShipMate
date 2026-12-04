import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

const db = TEST_DATABASE_URL;

describe.skipIf(!db)("a reply that hits its length limit", () => {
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

  const turnOver = async (id: string) => {
    for (let i = 0; i < 200; i++) {
      const [row] = await t.app.db.execute<{ turn_started_at: Date | null }>(
        sql`select turn_started_at from conversations where id = ${id}`,
      );
      if (!row?.turn_started_at) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("turn never ended");
  };

  const send = async (id: string, text: string) => {
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie } });
    ws.send(JSON.stringify({ type: "send", conversationId: id, text }));
    await new Promise((r) => setTimeout(r, 300));
    await turnOver(id);
    ws.terminate();
    return (await api("GET", `/api/conversations/${id}/messages`)).json().messages as {
      role: string;
      content: string;
      meta: Record<string, unknown> | null;
    }[];
  };

  it("leaves a note under the reply saying it stopped early", async () => {
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    // Long enough to fill the faux model's whole allowance (16K tokens at ~4 characters each);
    // pi itself retries a length stop that ended short of it.
    const long = `Step one: preheat the oven. ${"Stir. ".repeat(12_000)}Step two`;
    t.faux.setResponses([fauxAssistantMessage(long, { stopReason: "length" })]);
    const messages = await send(conv.id, "Write the whole recipe");
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "system"]);
    expect(messages[1]?.content).toBe(long);
    expect(messages[2]?.content).toBe("This reply hit its length limit and stopped early.");
    expect(messages[2]?.meta).toMatchObject({ cutOff: true });
    expect(String(messages[2]?.meta?.detail)).toMatch(/Continue/);
  });

  it("leaves no note when the reply finished on its own", async () => {
    const conv = (await api("POST", "/api/conversations", {})).json().conversation;
    t.faux.setResponses([fauxAssistantMessage("All done.")]);
    const messages = await send(conv.id, "Say hi");
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });
});

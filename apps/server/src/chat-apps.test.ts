import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { ServerEvent } from "@shipmate/core";
import { conversations } from "@shipmate/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

const db = TEST_DATABASE_URL;

describe.skipIf(!db)("Apps in the chat", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let cookie = "";
  const until = async (check: () => Promise<boolean> | boolean, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("timed out");
  };

  beforeAll(async () => {
    t = await testApp(db as string);
    const res = await t.app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { email: "owner@example.com", displayName: "Addison", password: "correct horse" },
    });
    cookie = String(res.headers["set-cookie"]).split(";")[0] ?? "";
  });
  afterAll(async () => {
    await t?.app.close();
  });

  it("tells the agent how to write an app the chat can run", async () => {
    const chat = (
      await t.app.inject({
        method: "POST",
        url: "/api/conversations",
        payload: {},
        headers: { cookie },
      })
    ).json().conversation;
    let prompt = "";
    t.faux.setResponses([
      (context) => {
        prompt = JSON.stringify(context);
        return fauxAssistantMessage("Here it is.");
      },
    ]);
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString()) as ServerEvent));
    ws.send(
      JSON.stringify({ type: "send", conversationId: chat.id, text: "make a tip calculator" }),
    );
    await until(() => events.some((e) => e.type === "status" && !e.busy));
    await until(
      async () =>
        (await t.app.db.select().from(conversations).where(eq(conversations.id, chat.id)))[0]
          ?.turnStartedAt === null,
    );
    ws.terminate();
    expect(prompt).toContain("## Apps in the chat");
    expect(prompt).toContain("export default function App()");
  });
});

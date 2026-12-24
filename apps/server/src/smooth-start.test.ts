import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { ServerEvent } from "@shipmate/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

const db = TEST_DATABASE_URL;

describe.skipIf(!db)("a quick start", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let cookie = "";
  const script = `export const words = ${JSON.stringify("ahoy ".repeat(2000))};`;

  beforeAll(async () => {
    const dist = mkdtempSync(join(tmpdir(), "shipmate-dist-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "index.html"), "<!doctype html><title>Shipmate</title>");
    writeFileSync(join(dist, "assets", "index-abc.js"), script);
    t = await testApp(db as string, { env: { WEB_DIST: dist } });
    const res = await t.app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { email: "o@example.com", displayName: "Addison", password: "correct horse" },
    });
    cookie = String(res.headers["set-cookie"]).split(";")[0] ?? "";
    await t.app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { defaultModel: "faux/m" },
      headers: { cookie },
    });
  });
  afterAll(async () => {
    await t?.app.close();
  });

  const chat = async (): Promise<string> =>
    (
      await t.app.inject({
        method: "POST",
        url: "/api/conversations",
        payload: {},
        headers: { cookie },
      })
    ).json().conversation.id;

  const connect = async () => {
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString())));
    return { ws, events };
  };

  it("compresses the app's files, but not a requested part of one", async () => {
    const get = (headers: Record<string, string>) =>
      t.app.inject({ method: "GET", url: "/assets/index-abc.js", headers });
    const packed = await get({ "accept-encoding": "gzip, br" });
    expect(packed.headers["content-encoding"]).toBe("br");
    expect(packed.rawPayload.length).toBeLessThan(script.length / 4);
    const plain = await get({});
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.payload).toBe(script);
    const part = await get({ "accept-encoding": "gzip, br", range: "bytes=0-9" });
    expect(part.statusCode).toBe(206);
    expect(part.payload).toBe(script.slice(0, 10));
  });

  it("says a page file from an older version is gone instead of sending the app's page", async () => {
    const gone = await t.app.inject({ method: "GET", url: "/assets/Lists-old.js" });
    expect(gone.statusCode).toBe(404);
    const page = await t.app.inject({ method: "GET", url: "/anything" });
    expect(page.payload).toContain("<title>Shipmate</title>");
  });

  it("opens the agent once when someone types and then sends, even before it is ready", async () => {
    const opened = vi.spyOn(t.app.services.mcp, "serversFor");
    t.faux.setResponses([fauxAssistantMessage("Aye."), fauxAssistantMessage("Aye again.")]);
    const { ws, events } = await connect();
    const replied = async (count: number) => {
      await vi.waitFor(
        () =>
          expect(events.filter((e) => e.type === "status" && e.busy === false)).toHaveLength(count),
        { timeout: 10_000 },
      );
    };
    const conversationId = await chat();
    ws.send(JSON.stringify({ type: "warm", conversationId }));
    ws.send(JSON.stringify({ type: "warm", conversationId }));
    ws.send(JSON.stringify({ type: "send", conversationId, text: "Hello" }));
    await replied(1);
    expect(opened).toHaveBeenCalledTimes(1);
    // Already open: typing the next message starts nothing.
    ws.send(JSON.stringify({ type: "warm", conversationId }));
    ws.send(JSON.stringify({ type: "send", conversationId, text: "And again" }));
    await replied(2);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === "error")).toBe(false);
    opened.mockRestore();
    ws.terminate();
  });

  it("leaves nothing behind when the chat is deleted while the agent gets ready", async () => {
    const { ws, events } = await connect();
    const conversationId = await chat();
    ws.send(JSON.stringify({ type: "warm", conversationId }));
    const gone = await t.app.inject({
      method: "DELETE",
      url: `/api/conversations/${conversationId}`,
      headers: { cookie },
    });
    expect(gone.statusCode).toBe(200);
    // Quiet about a chat that is gone; opening it is what says so.
    ws.send(JSON.stringify({ type: "warm", conversationId }));
    ws.send(JSON.stringify({ type: "watch", conversationId }));
    await vi.waitFor(() => expect(events.some((e) => e.type === "error")).toBe(true));
    expect(events.filter((e) => e.type === "error")).toHaveLength(1);
    expect(t.app.services.bridge.isBusy(conversationId)).toBe(false);
    ws.terminate();
  });
});

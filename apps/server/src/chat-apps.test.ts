import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { ServerEvent } from "@shipmate/core";
import { conversations, messages, publishedApps, users } from "@shipmate/db";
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

  const lookups: string[] = [];
  beforeAll(async () => {
    t = await testApp(db as string, {
      web: {
        lookup: async () => ["93.184.216.34"],
        fetch: async (input) => {
          const url = String(input);
          lookups.push(url);
          if (url.startsWith("https://html.duckduckgo.com")) {
            if (!url.includes("GPU")) return new Response("");
            const path = url.includes("interface") ? "layout" : "rules";
            return new Response(
              `<div class="result"><a class="result__a" href="https://example.org/${path}">Reference</a><a class="result__snippet">Invented snippet</a></div>`,
            );
          }
          const body = url.endsWith("/layout")
            ? "Accessible controls show upgrade prices next to the purchase button."
            : "The GPU power rating determines operating costs for each hour.";
          return new Response(`<html><body><p>${body}</p></body></html>`, {
            headers: { "content-type": "text/html" },
          });
        },
      },
    });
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

  it("reads references before coding and reuses notes only for the selected app", async () => {
    const { conversation } = (
      await t.app.inject({
        method: "POST",
        url: "/api/conversations",
        payload: {},
        headers: { cookie },
      })
    ).json();
    const [owner] = await t.app.db.select().from(users);
    if (!owner) throw new Error("owner missing");
    const send = (text: string) => t.app.services.bridge.send(owner, conversation.id, text);
    lookups.length = 0;
    const inputs: string[] = [];
    const answer = (title: string) =>
      fauxAssistantMessage(["```html", `<html><title>${title}</title></html>`, "```"].join("\n"));
    t.faux.setResponses([
      (ctx) => {
        inputs.push(JSON.stringify(ctx));
        lookups.push("synthesis");
        return fauxAssistantMessage(
          JSON.stringify({
            decisions: [
              {
                source: 1,
                decision: "Display cost per hour.",
                check: "Advance the clock by an hour.",
              },
            ],
          }),
        );
      },
      (ctx) => {
        inputs.push(JSON.stringify(ctx.messages.at(-1)));
        lookups.push("build");
        return answer("Rig");
      },
    ]);
    await send("Build a GPU tycoon game for private-project-73.");
    expect(lookups.filter((url) => url.startsWith("https://example.org/")).sort()).toEqual([
      "https://example.org/layout",
      "https://example.org/rules",
    ]);
    expect(lookups.slice(-2)).toEqual(["synthesis", "build"]);
    expect(lookups.join(" ")).not.toContain("private-project");
    expect(inputs[0]).toContain("operating costs");
    expect(inputs[0]).not.toContain("Invented snippet");
    expect(inputs[1]).toContain("Display cost per hour.");
    expect(inputs[1]).toContain("Accessible controls");
    const saved = (
      await t.app.inject({
        method: "GET",
        url: `/api/conversations/${conversation.id}/messages`,
        headers: { cookie },
      })
    )
      .json()
      .messages.at(-1);
    expect(saved.meta.tools).toMatchObject([
      { toolName: "app_research", summary: expect.stringContaining("incremental game") },
      { toolName: "app_notes", summary: expect.stringContaining("https://example.org/rules") },
      { toolName: "app_check" },
    ]);
    lookups.length = 0;
    for (const [request, title] of [
      ["Make an offline tip calculator", "Tip"],
      ['Change the "Rig" app: add a timer', "Rig"],
      ["Continue", "Rig"],
    ] as const) {
      t.faux.setResponses([
        (ctx) => {
          inputs.push(JSON.stringify(ctx.messages.at(-1)));
          return answer(title);
        },
      ]);
      await send(request);
    }
    expect(inputs[2]).not.toContain("cost per hour");
    expect(inputs[3]).toContain("Display cost per hour.");
    expect(inputs[4]).toContain("Display cost per hour.");
    expect(lookups).toEqual([]);
  });

  it("publishes an app written as files onto the reply, for people in the chat only", async () => {
    const chat = (
      await t.app.inject({
        method: "POST",
        url: "/api/conversations",
        payload: {},
        headers: { cookie },
      })
    ).json().conversation;
    const dir = t.app.services.crew.folder("captain").dir;
    mkdirSync(join(dir, "tavern", "src"), { recursive: true });
    writeFileSync(
      join(dir, "tavern", "index.html"),
      '<!doctype html><html><head><title>Fish Tavern</title><link rel="stylesheet" href="style.css"></head><body><div id="root"></div><script type="module" src="src/main.jsx"></script></body></html>',
    );
    writeFileSync(join(dir, "tavern", "style.css"), "body{color:teal}");
    writeFileSync(
      join(dir, "tavern", "src", "main.jsx"),
      'import { useState } from "react";\nimport { createRoot } from "react-dom/client";\nimport { fish } from "./fish.js";\nfunction App(){const [n,setN]=useState(0);return <button onClick={()=>setN(n+1)}>{fish} {n}</button>}\ncreateRoot(document.getElementById("root")).render(<App/>);\nfetch("levels/one.json");',
    );
    writeFileSync(join(dir, "tavern", "src", "fish.js"), 'export const fish = "Trout";');
    mkdirSync(join(dir, "tavern", "levels"), { recursive: true });
    writeFileSync(join(dir, "tavern", "levels", "one.json"), '{"pond":1}');
    writeFileSync(join(dir, ".secret.json"), '{"key":"no"}');

    const results: string[] = [];
    t.faux.setResponses([
      fauxAssistantMessage([fauxToolCall("publish_app", { path: "../../../etc" })]),
      (context) => {
        results.push(JSON.stringify(context.messages.at(-1)));
        return fauxAssistantMessage([
          fauxToolCall("publish_app", { path: "tavern", link: "members" }),
        ]);
      },
      (context) => {
        results.push(JSON.stringify(context.messages.at(-1)));
        return fauxAssistantMessage("Your tavern is ready.");
      },
    ]);
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString()) as ServerEvent));
    ws.send(JSON.stringify({ type: "send", conversationId: chat.id, text: "build the tavern" }));
    await until(() => events.some((e) => e.type === "status" && !e.busy));
    await until(
      async () =>
        (await t.app.db.select().from(conversations).where(eq(conversations.id, chat.id)))[0]
          ?.turnStartedAt === null,
    );
    ws.terminate();
    expect(results[0]).toContain("was not published");
    expect(results[1]).toContain("Fish Tavern");
    expect(results[1]).toContain("Home Screen");

    const messages = (
      await t.app.inject({
        method: "GET",
        url: `/api/conversations/${chat.id}/messages`,
        headers: { cookie },
      })
    ).json().messages;
    const reply = messages.at(-1);
    expect(reply.content).toBe("Your tavern is ready.");
    expect(reply.meta.apps).toMatchObject([{ title: "Fish Tavern", link: "members", files: 5 }]);
    const res = await t.app.inject({
      method: "GET",
      url: `/api/chat-apps/${reply.meta.apps[0].id}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const { html } = res.json() as { html: string };
    // Everything is inside: styles, the bundled modules, React from the app kit, the level file.
    expect(html).toContain("color: teal");
    expect(html).toContain("Trout");
    expect(html).toContain("__shipmateModules");
    expect(html).toContain("react@18/umd");
    expect(html).toContain('"levels/one.json":"data:application/json;base64,');
    expect(html).not.toContain("/src/main.jsx");
    expect(html).not.toContain(dir);
    // Not for people outside the chat, and not without signing in.
    expect(
      (await t.app.inject({ method: "GET", url: `/api/chat-apps/${reply.meta.apps[0].id}` }))
        .statusCode,
    ).toBe(401);
  });

  it("checks files without saving, rejects a later break, and allows a corrected publish", async () => {
    const { conversation } = (
      await t.app.inject({
        method: "POST",
        url: "/api/conversations",
        payload: {},
        headers: { cookie },
      })
    ).json();
    const [owner] = await t.app.db.select().from(users);
    if (!owner) throw new Error("owner missing");
    const folder = join(t.app.services.crew.folder("captain").dir, "arcade");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "index.html"), '<title>Dash</title><script src="play.js"></script>');
    const script = join(folder, "play.js");
    writeFileSync(script, "let n=0");
    const publish = (checkOnly = false) =>
      fauxAssistantMessage([
        fauxToolCall("publish_app", { path: "arcade", checkOnly, link: "anyone" }),
      ]);
    const results: string[] = [];
    t.faux.setResponses([
      publish(true),
      (ctx) => {
        results.push(JSON.stringify(ctx.messages.at(-1)));
        writeFileSync(script, "let n=;");
        return publish();
      },
      (ctx) => {
        results.push(JSON.stringify(ctx.messages.at(-1)));
        writeFileSync(script, "let n=1");
        return publish();
      },
      (ctx) => {
        results.push(JSON.stringify(ctx.messages.at(-1)));
        return fauxAssistantMessage("Open Dash.");
      },
    ]);
    await t.app.services.bridge.send(owner, conversation.id, "Create a game called Dash");
    expect(results[0]).toContain("No app, version or link");
    expect(results[1]).toMatch(/not published.*syntax error.*play.js/);
    expect(results[2]).toContain("Dash");
    const rows = await t.app.db
      .select()
      .from(publishedApps)
      .where(eq(publishedApps.conversationId, conversation.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.html).toContain("let n=1");
    const saved = (
      await t.app.inject({
        method: "GET",
        url: `/api/conversations/${conversation.id}/messages`,
        headers: { cookie },
      })
    )
      .json()
      .messages.at(-1);
    expect(saved.meta.apps).toMatchObject([{ title: "Dash", link: "link" }]);
    expect(
      saved.meta.tools.filter((tool: { toolName: string }) => tool.toolName === "app_check"),
    ).toMatchObject([{ isError: false }, { isError: true }, { isError: false }]);
  });

  it("lets the owner set how big an app may be, 50 MB unless changed", async () => {
    const put = (body: Record<string, unknown>) =>
      t.app.inject({ method: "PUT", url: "/api/settings", payload: body, headers: { cookie } });
    const get = async () =>
      (await t.app.inject({ method: "GET", url: "/api/settings", headers: { cookie } })).json();
    expect((await get()).appSizeMb).toBe(50);
    expect((await put({ appSizeMb: 0 })).statusCode).toBe(400);
    expect((await put({ appSizeMb: 500 })).statusCode).toBe(400);
    expect((await put({ appSizeMb: 100 })).json().appSizeMb).toBe(100);
    expect((await get()).appSizeMb).toBe(100);
    expect(await t.app.services.bridge.publishedApps.sizeLimitMb()).toBe(100);

    // An app's own link takes a page far over the old 3 MB cap, and keeps to the setting.
    const chat = (
      await t.app.inject({
        method: "POST",
        url: "/api/conversations",
        payload: {},
        headers: { cookie },
      })
    ).json().conversation;
    const [message] = await t.app.db
      .insert(messages)
      .values({ conversationId: chat.id, role: "assistant", content: "Here." })
      .returning();
    const host = (html: string) =>
      t.app.inject({
        method: "POST",
        url: "/api/apps",
        headers: { cookie },
        payload: {
          conversationId: chat.id,
          appKey: "big",
          messageId: message?.id,
          title: "Big",
          html,
        },
      });
    const big = `<!doctype html><p>${"x".repeat(12_000_000)}</p>`;
    expect((await host(big)).statusCode).toBe(200);
    await put({ appSizeMb: 5 });
    expect((await host(big)).statusCode).toBe(413);
    await put({ appSizeMb: 50 });
  });
});

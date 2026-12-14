import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { ServerEvent } from "@shipmate/core";
import { conversations } from "@shipmate/db";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { siteShell } from "./services/icons.js";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

const db = TEST_DATABASE_URL;

describe.skipIf(!db)("Apps with their own address", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let owner = "";
  let kid = "";
  const cookieOf = (res: { headers: Record<string, unknown> }) =>
    String(res.headers["set-cookie"]).split(";")[0] ?? "";
  const api = (
    method: "PUT" | "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    body?: unknown,
    cookie = owner,
  ) =>
    t.app.inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as object } : {}),
      headers: cookie ? { cookie } : {},
    });
  const until = async (check: () => Promise<boolean> | boolean) => {
    const end = Date.now() + 8000;
    while (Date.now() < end) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("timed out");
  };
  const say = async (conversationId: string, text: string, reply: string) => {
    t.faux.setResponses([fauxAssistantMessage(reply)]);
    const ws = await t.app.injectWS("/api/ws", { headers: { cookie: owner } });
    const events: ServerEvent[] = [];
    ws.on("message", (raw: Buffer) => events.push(JSON.parse(raw.toString()) as ServerEvent));
    ws.send(JSON.stringify({ type: "send", conversationId, text }));
    await until(() => events.some((e) => e.type === "status" && !e.busy));
    await until(async () => {
      const [c] = await t.app.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, conversationId));
      return c?.turnStartedAt === null;
    });
    ws.terminate();
  };

  beforeAll(async () => {
    t = await testApp(db as string, { web: { fetch: async () => new Response("") } });
    owner = cookieOf(
      await api(
        "POST",
        "/api/setup",
        { email: "owner@example.com", displayName: "Addison", password: "correct horse" },
        "",
      ),
    );
    await api("POST", "/api/users", {
      email: "kid@example.com",
      displayName: "Kid",
      password: "password1",
      role: "member",
    });
    kid = cookieOf(
      await api("POST", "/api/auth/login", { email: "kid@example.com", password: "password1" }, ""),
    );
  });
  afterAll(async () => {
    await t?.app.close();
  });

  const icon = {
    accent: "#7c3aed",
    svg: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2L22 22H2Z"/></svg>',
  };
  it("only the owner can set the public icon and reset to the original shell", async () => {
    expect((await api("PUT", "/api/site-icon", { icon }, kid)).statusCode).toBe(403);
    expect(
      (await api("PUT", "/api/site-icon", { icon: { ...icon, svg: "<svg><script/></svg>" } }))
        .statusCode,
    ).toBe(400);
    const r = await api("PUT", "/api/site-icon", { icon });
    expect(r.statusCode).toBe(200);
    const path = `/site-icon/${r.json().revision}`;
    const html = siteShell(
      '<head><link rel="icon" href="/old"></head>',
      await t.app.services.settings.getJson<string>("siteIcon"),
    );
    expect(html).not.toContain("/old");
    expect(html).toContain(`${path}/180.png`);
    const data = await api("GET", `${path}/180.png`, undefined, "");
    expect(await sharp(data.rawPayload).metadata()).toMatchObject({
      width: 180,
      height: 180,
      format: "png",
    });
    expect((await api("PUT", "/api/site-icon", { icon: null })).statusCode).toBe(200);
    expect((await api("GET", `${path}/180.png`)).statusCode).toBe(404);
  });

  const APP = `<!doctype html><html><head><title>Tip</title><script>var data=/*shipmate-data*/{};</script></head><body><p>hi</p><script>document.title="</script><b>x</b>"</script></body></html>`;

  it("hosts a chat's app at its own locked page, for anyone or members only", async () => {
    const chat = (await api("POST", "/api/conversations", {})).json().conversation;
    await say(chat.id, "make a tip app", "Here it is.");
    const msgs = (await api("GET", `/api/conversations/${chat.id}/messages`)).json().messages;
    const reply = msgs.find((m: { role: string }) => m.role === "assistant");
    const body = {
      conversationId: chat.id,
      appKey: "tip",
      messageId: reply.id,
      title: "Tip calculator!",
      html: APP,
      icon,
    };
    const made = await api("POST", "/api/apps", body);
    expect(made.statusCode).toBe(200);
    const app = made.json().app;
    expect(app).toMatchObject({ title: "Tip calculator!", access: "link", mine: true });
    expect(app.slug).toMatch(/^tip-calculator-[a-z0-9]{10}$/);

    // Hosting again moves the same address to the new version.
    const again = (await api("POST", "/api/apps", { ...body, title: "Tip calculator" })).json().app;
    expect(again.slug).toBe(app.slug);
    expect((await api("GET", `/api/apps?conversationId=${chat.id}`)).json().apps).toHaveLength(1);

    // Anyone can open it: locked rules, and the page cannot break out of its data block.
    const page = await api("GET", `/apps/${app.slug}`, undefined, "");
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(page.headers["content-security-policy"]).not.toContain("connect-src");
    expect(page.body).toContain('sandbox="allow-scripts allow-forms allow-modals"');
    expect(page.body).not.toContain("allow-same-origin");
    expect(page.body).not.toContain("<b>x</b>");
    expect(page.body.match(/<\/script>/g)).toHaveLength(2);

    const path = `/apps/${app.slug}/icons/${app.iconRevision}`;
    expect(page.body).toContain(`./${app.slug}/icons/${app.iconRevision}/180.png`);
    const manifest = (await api("GET", `${path}/manifest.webmanifest`, undefined, "")).json();
    expect(
      new URL(manifest.start_url, `https://example.org/base${path}/manifest.webmanifest`).pathname,
    ).toBe(`/base/apps/${app.slug}`);
    for (const size of [32, 180, 192, 512]) {
      const img = await api("GET", `${path}/${size}.png`, undefined, "");
      expect(await sharp(img.rawPayload).metadata()).toMatchObject({ width: size, height: size });
    }
    const png = (await api("GET", `${path}/32.png`)).rawPayload.toString("base64");
    const manual = (await api("PATCH", `/api/apps/${app.id}`, { icon: png })).json().app;
    expect(manual.customIcon).toBe(true);
    expect((await api("POST", "/api/apps", body)).json().app.iconRevision).toBe(
      manual.iconRevision,
    );
    expect(
      (await api("PATCH", `/api/apps/${app.id}`, { icon: null })).json().app.iconRevision,
    ).toBe(app.iconRevision);
    // Members only: a stranger goes to the sign-in page, someone signed in gets the app.
    await api("PATCH", `/api/apps/${app.id}`, { access: "members" });
    expect((await api("GET", `${path}/180.png`, undefined, "")).statusCode).toBe(404);
    expect((await api("GET", `${path}/manifest.webmanifest`, undefined, "")).statusCode).toBe(404);
    expect((await api("GET", `${path}/180.png`, undefined, kid)).statusCode).toBe(200);
    const stranger = await api("GET", `/apps/${app.slug}`, undefined, "");
    expect(stranger.statusCode).toBe(302);
    expect(stranger.headers.location).toBe(`../#/apps/${app.slug}`);
    expect(stranger.body).not.toContain("shipmate-data");
    expect((await api("GET", `/apps/${app.slug}`, undefined, kid)).statusCode).toBe(200);

    // Other people cannot change it or see it in their list.
    expect((await api("DELETE", `/api/apps/${app.id}`, undefined, kid)).statusCode).toBe(404);
    expect((await api("GET", "/api/apps", undefined, kid)).json().apps).toHaveLength(0);
    // Nor host from a chat they cannot read.
    expect((await api("POST", "/api/apps", body, kid)).statusCode).toBe(404);

    await api("DELETE", `/api/apps/${app.id}`);
    expect((await api("GET", `/apps/${app.slug}`, undefined, "")).statusCode).toBe(404);
  });

  it("will not host apps from a private chat", async () => {
    const chat = (await api("POST", "/api/conversations", { private: true })).json().conversation;
    await say(chat.id, "make a game", "Here.");
    const msgs = (await api("GET", `/api/conversations/${chat.id}/messages`)).json().messages;
    const reply = msgs.find((m: { role: string }) => m.role === "assistant");
    const res = await api("POST", "/api/apps", {
      conversationId: chat.id,
      appKey: "game",
      messageId: reply.id,
      title: "Game",
      html: APP,
    });
    expect(res.statusCode).toBe(400);
  });
});

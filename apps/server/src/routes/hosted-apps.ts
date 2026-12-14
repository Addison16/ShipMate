import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { requireRole } from "../auth.js";
import { MAX_APP_HTML } from "../services/hosted-apps.js";
import {
  appIcon,
  iconLinks,
  Mark,
  normalizeIcon,
  revision,
  serveIcon,
  Upload,
} from "../services/icons.js";
import type { Services } from "../services.js";

/** Where hosted apps live: a page each, outside /api, opened without the Shipmate app. */
export const HOSTED_APP_PREFIX = "/apps/";

const Access = z.enum(["link", "members"]);

// Only the trusted wrapper needs same-site artwork. Apply stricter rules to srcdoc
// before any user HTML, including documents posted directly to the hosting API.
const BASE_RULES =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; ";
export const HOSTED_APP_RULES =
  BASE_RULES +
  "img-src 'self' data: blob:; manifest-src 'self'; frame-src 'self'; frame-ancestors 'self'";
const FRAME_HEAD = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${BASE_RULES}img-src data: blob:; frame-src 'none'">`;

/** Text made safe to put between tags. */
const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

/** JSON that can sit inside a <script> element without ending it. */
const scriptJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

const HEAD = (title: string, links = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
  `<meta name="viewport" content="width=device-width,initial-scale=1">` +
  `<meta name="robots" content="noindex,nofollow">` +
  `<meta name="apple-mobile-web-app-capable" content="yes">` +
  `<meta name="mobile-web-app-capable" content="yes">` +
  links +
  `<meta name="apple-mobile-web-app-title" content="${escapeHtml(title)}">` +
  `<title>${escapeHtml(title)}</title>` +
  `<style>html,body{margin:0;height:100%;background:#fff}iframe{display:block;border:0;width:100%;height:100%}` +
  `.note{font:16px/1.5 system-ui,sans-serif;max-width:28rem;margin:20vh auto;padding:0 20px;color:#1e293b}` +
  `.note a{color:#0f766e}@media (prefers-color-scheme:dark){body{background:#0f172a}.note{color:#e2e8f0}.note a{color:#5eead4}}</style></head>`;

/**
 * The page for one hosted app. The app itself runs in a frame with no origin of its own (no
 * `allow-same-origin`), so it cannot read this site's cookies or call its API. This page only
 * keeps the app's saved data in this browser, under the app's own name.
 */
export function hostedAppPage(
  app: { slug: string; title: string; html: string },
  rev?: string,
): string {
  const key = `shipmate.hosted.${app.slug}`;
  return `${HEAD(app.title, rev ? iconLinks(`./${encodeURIComponent(app.slug)}/icons/${rev}`) : "")}<body><iframe id="app" title="${escapeHtml(app.title)}" sandbox="allow-scripts allow-forms allow-modals" referrerpolicy="no-referrer"></iframe>
<script id="doc" type="application/json">${scriptJson(app.html)}</script>
<script>(function(){
var key=${scriptJson(key)},limit=524288,frame=document.getElementById("app");
var doc=JSON.parse(document.getElementById("doc").textContent);
var saved="{}";
try{var raw=localStorage.getItem(key);if(raw&&raw.length<=limit){var p=JSON.parse(raw);if(p&&typeof p==="object"&&!Array.isArray(p))saved=JSON.stringify(p)}}catch(e){}
saved=saved.replace(/</g,"\\\\u003c").replace(/\\u2028/g,"\\\\u2028").replace(/\\u2029/g,"\\\\u2029");
frame.srcdoc=${scriptJson(FRAME_HEAD)}+doc.replace(/^\\s*<!doctype[^<>]*>/i,"").replace("/*shipmate-data*/{}",function(){return "/*shipmate-data*/"+saved});
addEventListener("message",function(e){
if(e.source!==frame.contentWindow)return;var m=e.data;
if(!m||m.type!=="shipmate-app:storage"||!m.data||typeof m.data!=="object"||Array.isArray(m.data))return;
for(var k in m.data)if(typeof m.data[k]!=="string")return;
var json=JSON.stringify(m.data);if(json.length>limit)return;
try{localStorage.setItem(key,json)}catch(e){}
});
})();</script></body></html>`;
}

/**
 * The web app's sign-in page for a members-only app, which opens the app again once signed in.
 * Relative, so it works when Shipmate lives under a sub-path behind a proxy.
 */
export const appSignInUrl = (slug: string) => `../#/apps/${encodeURIComponent(slug)}`;

function notePage(reply: FastifyReply, status: number, title: string, body: string) {
  return reply
    .code(status)
    .header("content-type", "text/html; charset=utf-8")
    .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'")
    .header("cache-control", "no-store")
    .send(`${HEAD(title)}<body><div class="note">${body}</div></body></html>`);
}

export async function hostedAppRoutes(app: FastifyInstance, s: Services) {
  app.get<{ Querystring: { conversationId?: string } }>("/api/apps", async (req) => {
    const conversationId = z.string().uuid().optional().parse(req.query.conversationId);
    return { apps: await s.hostedApps.list(req.user, conversationId) };
  });

  app.post("/api/apps", { bodyLimit: Math.round(MAX_APP_HTML * 1.5) }, async (req) => {
    const body = z
      .object({
        conversationId: z.string().uuid(),
        appKey: z.string().trim().min(1).max(80),
        messageId: z.string().uuid(),
        title: z.string().trim().min(1).max(80),
        html: z.string().min(1).max(MAX_APP_HTML),
        access: Access.optional(),
        icon: Mark.optional(),
      })
      .parse(req.body);
    return { app: await s.hostedApps.host(req.user, body) };
  });

  // An app an agent published as files: JSON, so the page never opens on this site by itself.
  app.get<{ Params: { id: string } }>("/api/chat-apps/:id", async (req, reply) => {
    reply.header("cache-control", "private, max-age=31536000, immutable");
    return s.bridge.publishedApps.read(req.user.id, req.params.id);
  });

  app.patch<{ Params: { id: string } }>("/api/apps/:id", async (req) => {
    const body = z
      .object({ access: Access.optional(), icon: Upload.nullable().optional() })
      .parse(req.body);
    return { app: await s.hostedApps.update(req.user, req.params.id, body) };
  });

  app.delete<{ Params: { id: string } }>("/api/apps/:id", async (req) => {
    await s.hostedApps.remove(req.user, req.params.id);
    return { ok: true };
  });

  app.put("/api/site-icon", async (req) => {
    requireRole(req.user, "owner");
    const { icon } = z.object({ icon: z.union([Mark, Upload]).nullable() }).parse(req.body);
    const png = icon === null ? null : await normalizeIcon(icon);
    await s.settings.setJson("siteIcon", png ?? "");
    return { revision: png ? revision(png) : null };
  });
  app.get<{ Params: { rev: string; asset: string } }>(
    "/site-icon/:rev/:asset",
    async (req, reply) => {
      const png = await s.settings.getJson<string>("siteIcon");
      if (!png || revision(png) !== req.params.rev) return reply.code(404).send();
      return serveIcon(reply, req.params.asset, png, "Shipmate");
    },
  );
  app.get<{ Params: { slug: string; rev: string; asset: string } }>(
    `${HOSTED_APP_PREFIX}:slug/icons/:rev/:asset`,
    async (req, reply) => {
      const row = await s.hostedApps.artwork(req.params.slug);
      if (!row || (row.access === "members" && !(await s.sessions.user(req))))
        return reply.code(404).send();
      const { rev, png } = appIcon(row);
      if (rev !== req.params.rev) return reply.code(404).send();
      return serveIcon(reply, req.params.asset, png, row.title, row.slug);
    },
  );

  app.get<{ Params: { slug: string } }>(`${HOSTED_APP_PREFIX}:slug`, async (req, reply) => {
    const row = await s.hostedApps.bySlug(req.params.slug);
    if (!row) {
      return notePage(reply, 404, "App not found", "<p>This app is not shared any more.</p>");
    }
    if (row.access === "members" && !(await s.sessions.user(req))) {
      // Shipmate's own sign-in page, in this install's look, which comes back here after.
      return reply.header("cache-control", "no-store").redirect(appSignInUrl(row.slug));
    }
    return reply
      .header("content-type", "text/html; charset=utf-8")
      .header("content-security-policy", HOSTED_APP_RULES)
      .header("x-content-type-options", "nosniff")
      .header("referrer-policy", "no-referrer")
      .header("x-robots-tag", "noindex, nofollow")
      .header("cache-control", "no-store")
      .send(hostedAppPage(row, appIcon(row).rev));
  });
}

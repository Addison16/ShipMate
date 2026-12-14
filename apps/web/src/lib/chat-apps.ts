import {
  type AppIcon,
  type ChatApp,
  chatApp,
  cleanAppTitle as clean,
  MAX_LOGO_LENGTH,
  type PublishedAppRef,
  sanitizeLogoSvg,
} from "@shipmate/core";
import { request } from "../api.js";
import { parseMarkdown } from "./markdown.js";

export { type AppFlavor, type ChatApp, chatApp } from "@shipmate/core";

export interface AppVersion extends ChatApp {
  /** The message the version came in, so the same version found twice is counted once. */
  messageId: string;
}

function publishedIcon(input: unknown): AppIcon | undefined {
  if (!input || typeof input !== "object") return;
  const { accent, svg } = input as Record<string, unknown>;
  if (typeof accent !== "string" || !/^#[0-9a-f]{6}$/i.test(accent)) return;
  if (typeof svg !== "string" || svg.length > MAX_LOGO_LENGTH) return;
  const clean = sanitizeLogoSvg(svg);
  if ("svg" in clean && clean.svg.length <= MAX_LOGO_LENGTH) return { accent, svg: clean.svg };
}

/** The apps a reply carries as files (`meta.apps`), read defensively. */
export function publishedApps(meta: Record<string, unknown> | null | undefined): PublishedAppRef[] {
  const list = meta?.apps;
  if (!Array.isArray(list)) return [];
  return list.flatMap((a): PublishedAppRef[] => {
    if (!a || typeof a !== "object") return [];
    const o = a as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.title !== "string" || !o.title.trim()) return [];
    const icon = publishedIcon(o.icon);
    return [
      {
        id: o.id,
        title: clean(o.title) || "App",
        size: typeof o.size === "number" ? o.size : 0,
        files: typeof o.files === "number" ? o.files : 1,
        ...(icon ? { icon } : {}),
        ...((o.link === "link" || o.link === "members") && typeof o.linkFor === "string"
          ? { link: o.link, linkFor: o.linkFor }
          : {}),
      },
    ];
  });
}

const published = new Map<string, ChatApp>();
/** An app published as files, as a chat app: the same object each time, so screens keep it. */
export function publishedApp(ref: PublishedAppRef): ChatApp {
  const known = published.get(ref.id);
  if (known) return known;
  const app: ChatApp = {
    key: ref.title.toLowerCase(),
    title: ref.title,
    flavor: "html",
    lang: "html",
    text: `<!-- app ${ref.id} -->`,
    source: ref,
  };
  published.set(ref.id, app);
  return app;
}

/** Every app version in a chat's messages, oldest first. */
export function appVersions(
  messages: { id: string; text: string; meta?: Record<string, unknown> | null }[],
): AppVersion[] {
  const out: AppVersion[] = [];
  for (const m of messages) {
    if (m.text.includes("```") || m.text.includes("~~~")) {
      for (const block of parseMarkdown(m.text)) {
        if (block.t !== "code" || block.open) continue;
        const app = chatApp(block.lang, block.text);
        if (app) out.push({ ...app, messageId: m.id });
      }
    }
    for (const ref of publishedApps(m.meta)) out.push({ ...publishedApp(ref), messageId: m.id });
  }
  return out;
}

const sources = new Map<string, Promise<string>>();
/** An app's code: as written, or loaded from the server for an app published as files. */
export function appSource(app: ChatApp): Promise<string> {
  const ref = app.source;
  if (!ref) return Promise.resolve(app.text);
  let text = sources.get(ref.id);
  if (!text) {
    text = request<{ html: string }>("GET", `/api/chat-apps/${encodeURIComponent(ref.id)}`).then(
      (r) => r.html,
    );
    text.catch(() => sources.delete(ref.id));
    sources.set(ref.id, text);
  }
  return text;
}

/** A file name to save an app under. */
export function appFileName(app: ChatApp): string {
  const base =
    app.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "app";
  return `${base}.${app.flavor === "html" ? "html" : app.lang}`;
}

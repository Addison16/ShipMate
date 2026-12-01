/**
 * Apps in a chat: a page or a React component an agent wrote in a code block, which Shipmate
 * runs beside the chat. Sending the whole block again under the same title makes a new version.
 */
import type { PublishedAppRef } from "@shipmate/core";
import { request } from "../api.js";
import { parseMarkdown } from "./markdown.js";

export type AppFlavor = "html" | "react";

export interface ChatApp {
  /** Versions of one app share this: its title in lower case. */
  key: string;
  title: string;
  flavor: AppFlavor;
  lang: string;
  /** The code. For an app published as files, a stand-in naming it: load it with appSource. */
  text: string;
  /** An app an agent published as files (`publish_app`), kept on the server. */
  source?: PublishedAppRef | undefined;
}

export interface AppVersion extends ChatApp {
  /** The message the version came in, so the same version found twice is counted once. */
  messageId: string;
}

const HTML_LANGS = new Set(["html", "htm", "app"]);
const REACT_LANGS = new Set(["jsx", "tsx", "react", "app"]);

const clean = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 60);

/** "TipCalculator" or "tip_calculator" → "Tip Calculator". */
function words(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function looksLikeReact(text: string): boolean {
  const importsReact = /\bfrom\s+["']react["']|require\(\s*["']react["']\s*\)/.test(text);
  const component =
    /export\s+default\b/.test(text) || /\bfunction\s+App\s*\(|\bconst\s+App\s*=/.test(text);
  const jsx = /<[A-Za-z][\w.]*[\s/>]/.test(text);
  return (importsReact && (component || jsx)) || (component && jsx);
}

function reactTitle(text: string): string {
  const named = /^\s*(?:\/\/|\/\*+|\*)\s*title:\s*(.+?)\s*(?:\*\/)?$/im.exec(text)?.[1];
  if (named && clean(named)) return clean(named);
  const fn = /export\s+default\s+(?:function|class)\s+([A-Za-z_$][\w$]*)/.exec(text)?.[1];
  if (fn && fn !== "App") return words(fn);
  return "App";
}

function htmlTitle(text: string): string {
  const title = /<title[^<>]{0,200}>([^<]{1,200})<\/title>/i.exec(text)?.[1];
  if (title && clean(title)) return clean(title);
  const heading = /<h1[^<>]{0,200}>([^<]{1,200})<\/h1>/i.exec(text)?.[1];
  return heading && clean(heading) ? clean(heading) : "App";
}

/**
 * The app a code block holds, or null for ordinary code. A whole page, or a page with a script,
 * is an app; a short HTML snippet stays a code example. A React component is an app.
 */
export function chatApp(lang: string, text: string): ChatApp | null {
  const l = lang.trim().toLowerCase();
  const start = text.trimStart().slice(0, 200).toLowerCase();
  if (start.startsWith("<svg")) return null;
  const fullPage = start.startsWith("<!doctype html") || start.startsWith("<html");
  if ((HTML_LANGS.has(l) || l === "") && (fullPage || (l !== "" && /<script\b/i.test(text)))) {
    const title = htmlTitle(text);
    return { key: title.toLowerCase(), title, flavor: "html", lang: "html", text };
  }
  if (l === "app" && !looksLikeReact(text)) {
    const title = htmlTitle(text);
    return { key: title.toLowerCase(), title, flavor: "html", lang: "html", text };
  }
  if (REACT_LANGS.has(l) && looksLikeReact(text)) {
    const title = reactTitle(text);
    const typed = l === "tsx";
    return { key: title.toLowerCase(), title, flavor: "react", lang: typed ? "tsx" : "jsx", text };
  }
  return null;
}

/** The apps a reply carries as files (`meta.apps`), read defensively. */
export function publishedApps(meta: Record<string, unknown> | null | undefined): PublishedAppRef[] {
  const list = meta?.apps;
  if (!Array.isArray(list)) return [];
  return list.flatMap((a): PublishedAppRef[] => {
    if (!a || typeof a !== "object") return [];
    const o = a as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.title !== "string" || !o.title.trim()) return [];
    return [
      {
        id: o.id,
        title: clean(o.title) || "App",
        size: typeof o.size === "number" ? o.size : 0,
        files: typeof o.files === "number" ? o.files : 1,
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

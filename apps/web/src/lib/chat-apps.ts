/**
 * Apps in a chat: a page or a React component an agent wrote in a code block, which Shipmate
 * runs beside the chat. Sending the whole block again under the same title makes a new version.
 */
import { parseMarkdown } from "./markdown.js";

export type AppFlavor = "html" | "react";

export interface ChatApp {
  /** Versions of one app share this: its title in lower case. */
  key: string;
  title: string;
  flavor: AppFlavor;
  lang: string;
  text: string;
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

/** Every app version in a chat's messages, oldest first. */
export function appVersions(messages: { id: string; text: string }[]): AppVersion[] {
  const out: AppVersion[] = [];
  for (const m of messages) {
    if (!m.text.includes("```") && !m.text.includes("~~~")) continue;
    for (const block of parseMarkdown(m.text)) {
      if (block.t !== "code" || block.open) continue;
      const app = chatApp(block.lang, block.text);
      if (app) out.push({ ...app, messageId: m.id });
    }
  }
  return out;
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

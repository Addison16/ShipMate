/**
 * Apps in a chat: a page or a React component an agent wrote in a code block, which Shipmate
 * runs beside the chat. Sending the whole block again under the same title makes a new version.
 */
import type { PublishedAppRef } from "./api.js";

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

const HTML_LANGS = new Set(["html", "htm", "app"]);
const REACT_LANGS = new Set(["jsx", "tsx", "react", "app"]);

export const cleanAppTitle = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 60);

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
  if (named && cleanAppTitle(named)) return cleanAppTitle(named);
  const fn = /export\s+default\s+(?:function|class)\s+([A-Za-z_$][\w$]*)/.exec(text)?.[1];
  if (fn && fn !== "App") return words(fn);
  return "App";
}

function htmlTitle(text: string): string {
  const title = /<title[^<>]{0,200}>([^<]{1,200})<\/title>/i.exec(text)?.[1];
  if (title && cleanAppTitle(title)) return cleanAppTitle(title);
  const heading = /<h1[^<>]{0,200}>([^<]{1,200})<\/h1>/i.exec(text)?.[1];
  return heading && cleanAppTitle(heading) ? cleanAppTitle(heading) : "App";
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

/** Script URLs the locked preview replaces with its own bundled libraries. */
export const TAILWIND_SRC =
  /^https?:\/\/(cdn\.tailwindcss\.com|[^/]+\/(npm\/)?@tailwindcss\/browser)/i;
export const REACT_SRC =
  /\/(react|react-dom)(@[^/]*)?\/(umd|dist|cjs)\/|\/react(-dom)?\/[\d.]+\/|\/(react|react-dom)(\.production|\.development)/i;
export const BABEL_SRC = /babel/i;

export const FENCE_RE = /^\s{0,3}(```+|~~~+)\s*([\w+-]*)\s*$/;
/** Read exactly the same complete code block in the chat renderer and the app checks. */
export function readFence(lines: string[], i: number, fence: RegExpExecArray) {
  const marker = fence[1] ?? "```";
  const body: string[] = [];
  i++;
  while (i < lines.length && !(lines[i] ?? "").trim().startsWith(marker)) {
    body.push(lines[i] ?? "");
    i++;
  }
  const open = i >= lines.length;
  return { lang: fence[2] ?? "", text: body.join("\n"), open, next: i + 1 };
}

/** Match build requests and the panel's Change and Fix it prompts, not ordinary app support. */
export function appBuildRequest(request: string): boolean {
  const text = request.trim().split(/^[ \t]*(?:```|~~~)/m, 1)[0] ?? "";
  if (/^(?:The "[^\n]*" app shows this error:|Change the "[^\n]*" app:)/i.test(text)) return true;
  if (
    /^(?:how (?:can|do|would|to)|why|what|where|which|explain|recommend|find|search|compare)\b/i.test(
      text,
    )
  )
    return false;
  // A path or repo name like "acme/app" shouldn't start app research or load build tools.
  return /\b(?:make|build|create|code|develop|design|write|implement|update|change|improve|fix|repair|debug|add|finish|revise|rebuild|want|need|give me|would like|i['’]d like)\b[^.!?\n]{0,160}(?<!\/)\b(?:app|application|game|calculator|tracker|quiz|dashboard|simulator|simulation|tycoon|interactive (?:chart|page)|landing page|web ?(?:app|page)|platformer|tic[- ]tac[- ]toe)\b/i.test(
    text,
  );
}

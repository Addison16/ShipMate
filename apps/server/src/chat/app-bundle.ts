/**
 * An app an agent wrote as files, put into one page that runs in a chat's locked frame (no
 * network): its scripts and styles are written into the page (ES modules, JSX and TypeScript
 * bundled with esbuild), pictures, sounds and fonts become data addresses, and files its code
 * loads by name (`fetch("level.json")`, `new Audio("hit.mp3")`) are kept in a small table the page
 * looks in first.
 */
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type BuildFailure, build, type Plugin } from "esbuild";
import {
  AppBundleError,
  checkedPage,
  checkScript,
  missingAsset,
  REACT_MODULES,
} from "./app-check.js";

export { AppBundleError } from "./app-check.js";

/** Largest bundled page unless told otherwise, in characters (about bytes). */
export const DEFAULT_APP_BUNDLE = 50_000_000;
/** Most files one app may take in. */
const MAX_FILES = 400;
/** Files written into the page as code or styles. */
const INLINED = /\.(m?js|jsx|tsx?|mts|css)$/i;
/** Folders an app's files are never taken from. */
const SKIP_DIRS = new Set(["node_modules", "dist-ssr", "__pycache__"]);

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".json": "application/json",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".xml": "application/xml",
  ".glsl": "text/plain",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
};

/** A CDN tag the web app swaps for its built-in React (see htmlDocument in app-frame.ts). */
const REACT_TAG = '<script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>';

const posix = (p: string) => p.split(sep).join("/");
const inlineScript = (js: string) => js.replace(/<\/script/gi, "<\\/script");
const inlineStyle = (css: string) => css.replace(/<\/style/gi, "<\\/style");
const attr = (tag: string, name: string) =>
  new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
const attrValue = (m: RegExpExecArray | null) => (m ? (m[1] ?? m[2] ?? m[3] ?? "") : null);

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** The bundled app, ready to show. */
export interface AppBundle {
  html: string;
  /** From the page's <title>, else the folder's name. */
  title: string;
  /** Files taken in. */
  files: number;
}

/**
 * Bundle the app at `path` (a folder holding index.html, or an .html file). Relative paths are
 * looked for in each of `bases` in turn; every file must sit inside one of `roots`.
 */
export async function bundleApp(
  path: string,
  {
    bases,
    roots,
    maxChars = DEFAULT_APP_BUNDLE,
  }: { bases: string[]; roots: string[]; maxChars?: number },
): Promise<AppBundle> {
  const limit = `${Math.round(maxChars / 1_000_000)} MB`;
  const tooBig = (chars: number) =>
    new AppBundleError(
      `The app comes to ${Math.round(chars / 1_000_000)} MB or more, over the ${limit} limit. Make pictures and sounds smaller or fewer (an owner can raise the limit under Settings, Chat and apps).`,
    );
  if (!path.trim()) throw new AppBundleError("Give the app's folder or .html file as `path`.");
  const realRoots = (await Promise.all(roots.map((r) => realpath(r).catch(() => null)))).filter(
    (r): r is string => r !== null,
  );
  const inside = (p: string) =>
    realRoots.find((r) => p === r || p.startsWith(r.endsWith(sep) ? r : r + sep));
  /** A real path inside the roots, with no hidden folder or file on the way; else null. */
  const allowed = async (p: string): Promise<string | null> => {
    let real: string;
    try {
      real = await realpath(p);
    } catch {
      return null;
    }
    const root = inside(real);
    if (!root) return null;
    if (
      relative(root, real)
        .split(sep)
        .some((s) => s.startsWith("."))
    )
      return null;
    return real;
  };

  let entry: string | null = null;
  for (const base of isAbsolute(path) ? [""] : bases) {
    const candidate = base ? resolve(base, path) : path;
    if (await exists(candidate)) {
      entry = candidate;
      break;
    }
  }
  if (!entry) {
    throw new AppBundleError(
      `${path} was not found. Give a path in your working folder (or a full path), to the app's folder or its .html file.`,
    );
  }
  const real = await allowed(entry);
  if (!real) {
    throw new AppBundleError(
      `${path} is outside your working folder, or hidden. Put the app in your working folder.`,
    );
  }
  let page = real;
  if ((await stat(real)).isDirectory()) {
    page = join(real, "index.html");
    if (!(await exists(page))) {
      const htmls = (await readdir(real)).filter((f) => /\.html?$/i.test(f));
      if (htmls.length !== 1) {
        throw new AppBundleError(
          `${path} has no index.html. Name the app's page index.html, or give the .html file as the path.`,
        );
      }
      page = join(real, htmls[0] as string);
    }
  } else if (!/\.html?$/i.test(real)) {
    throw new AppBundleError("`path` must be the app's folder or its .html file.");
  }
  // The page itself may be a link too: it must stay inside, like every file it uses.
  const checked = await allowed(page);
  if (!checked || !(await stat(checked)).isFile() || !/\.html?$/i.test(checked)) {
    throw new AppBundleError(
      `${path}'s page is outside your working folder, or hidden. Put the app in your working folder.`,
    );
  }
  page = checked;
  const dir = dirname(page);
  const used = new Set<string>([page]);
  const take = (p: string) => {
    used.add(p);
    if (used.size > MAX_FILES) {
      throw new AppBundleError(
        `The app uses over ${MAX_FILES} files. Put fewer, bigger files in it.`,
      );
    }
  };

  /** A file the page points to, or null for addresses elsewhere (and ones not found). */
  const local = async (ref: string, from = dir): Promise<string | null> => {
    const r = ref.trim();
    if (!r || r.startsWith("#") || r.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(r))
      return null;
    let clean = r.split(/[?#]/)[0] ?? "";
    try {
      clean = decodeURIComponent(clean);
    } catch {}
    const target = clean.startsWith("/") ? join(dir, clean) : resolve(from, clean);
    return allowed(target);
  };

  /** What the files put in so far come to once written as data addresses. */
  let embedded = 0;
  const dataUrl = async (file: string) => {
    take(file);
    // Checked before reading, so one huge video cannot fill the server's memory.
    embedded += Math.ceil((await stat(file)).size / 3) * 4 + 40;
    if (embedded > maxChars) throw tooBig(embedded);
    const mime = MIME[extname(file).toLowerCase()] ?? "application/octet-stream";
    return `data:${mime};base64,${(await readFile(file)).toString("base64")}`;
  };

  /** url(...) in CSS: files next to it become data addresses. */
  const cssUrls = (css: string, from: string) =>
    replaceEach(css, /url\(\s*(["']?)([^"')]+)\1\s*\)/gi, async (m) => {
      const file = await local(m[2] ?? "", from);
      return file ? `url("${await dataUrl(file)}")` : m[0];
    });

  const guard: Plugin = {
    name: "shipmate-app",
    setup(b) {
      b.onResolve({ filter: /^(https?:)?\/\//i }, ({ path }) => ({
        errors: [
          {
            text: `Cannot load "${path.split(/[?#]/, 1)[0]?.slice(0, 100)}" offline. Include it in the app.`,
          },
        ],
      }));
      b.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, (args) =>
        REACT_MODULES.has(args.path) ? { path: args.path, namespace: "shipmate-react" } : undefined,
      );
      b.onLoad({ filter: /.*/, namespace: "shipmate-react" }, (args) => ({
        contents: `module.exports = window.__shipmateModules[${JSON.stringify(args.path)}];`,
        loader: "js",
      }));
      b.onLoad({ filter: /.*/, namespace: "file" }, async (args) => {
        const ok = await allowed(args.path);
        if (!ok) {
          return {
            errors: [{ text: `${args.path} is outside the app's working folder, or hidden` }],
          };
        }
        take(ok);
        return undefined;
      });
    },
  };

  let usesReact = false;
  /** Run esbuild on one entry (a file, or inline code read from `from`). */
  const bundle = async (
    input: { file: string } | { code: string; from: string },
    format: "esm" | "iife",
  ): Promise<{ js: string; css: string }> => {
    try {
      const result = await build({
        ...("file" in input
          ? { entryPoints: [input.file] }
          : {
              stdin: {
                contents: input.code,
                resolveDir: input.from,
                loader: "tsx",
                sourcefile: "inline.js",
              },
            }),
        bundle: true,
        write: false,
        outdir: "/shipmate-app-out",
        absWorkingDir: dir,
        format,
        platform: "browser",
        target: "es2022",
        jsx: "automatic",
        charset: "utf8",
        logLevel: "silent",
        metafile: true,
        loader: {
          ...Object.fromEntries(
            Object.keys(MIME)
              .filter((e) => !/^\.(json|css|js|mjs|txt|csv|xml|glsl)$/.test(e))
              .map((e) => [e, "dataurl" as const]),
          ),
          ".txt": "text",
          ".csv": "text",
          ".xml": "text",
          ".glsl": "text",
          ".js": "jsx",
        },
        plugins: [guard],
      });
      if (Object.keys(result.metafile?.inputs ?? {}).some((i) => i.startsWith("shipmate-react:"))) {
        usesReact = true;
      }
      let js = "";
      let css = "";
      for (const f of result.outputFiles ?? []) {
        if (f.path.endsWith(".css")) css += f.text;
        else if (f.path.endsWith(".js")) js += f.text;
      }
      return { js, css };
    } catch (err) {
      const failure = err as Partial<BuildFailure>;
      const first = failure.errors?.[0];
      if (!first) throw err;
      const where = first.location
        ? ` (${posix(relative(dir, resolve(dir, first.location.file)))}:${first.location.line})`
        : "";
      const hint = /Could not resolve "([^".][^"]*)"/.exec(first.text)
        ? " Only React is built in; any other package must be written into the app's own files."
        : "";
      throw new AppBundleError(
        `The app's code could not be put together: ${first.text}${where}.${hint}`,
      );
    }
  };

  const pageSize = (await stat(page)).size;
  if (pageSize > maxChars * 4) throw tooBig(pageSize);
  let html = (await readFile(page, "utf8")).replace(/^﻿/, "");
  const parts: string[] = [];
  /** Deferred classic scripts, run in order once the page is read. */
  const deferred: string[] = [];
  let last = 0;
  // Parse before embedding assets so the checker never has to scan a generated file table.
  for (const { name, attrs, positions, start, end, line, code } of await checkedPage(html, true)) {
    const original = html.slice(start, end);
    parts.push(html.slice(last, start));
    last = end;
    if (name === "script") {
      const module = attrs.get("type")?.trim().toLowerCase() === "module";
      const src = attrs.get("src");
      const file = src ? await local(src) : null;
      if (src && (!file || !(await stat(file)).isFile())) throw missingAsset("script", src, line);
      if (file && !module && !/\.(jsx|tsx|ts|mts)$/i.test(file)) {
        take(file);
        const js = await readFile(file, "utf8");
        checkScript(js, basename(file));
        const tag = `<script>${inlineScript(js)}</script>`;
        if (attrs.has("defer")) deferred.push(tag);
        else parts.push(tag);
      } else if (file || module) {
        const out = await bundle(file ? { file } : { code, from: dir }, module ? "esm" : "iife");
        if (out.css) parts.push(`<style>${inlineStyle(out.css)}</style>`);
        const tag = `<script${module ? ' type="module"' : ""}>${inlineScript(out.js)}</script>`;
        if (!module && attrs.has("defer")) deferred.push(tag);
        else parts.push(tag);
      } else parts.push(original);
      continue;
    }
    if (name === "link") {
      const rel = attrs.get("rel")?.toLowerCase().split(/\s+/) ?? [];
      const href = attrs.get("href");
      const file = href ? await local(href) : null;
      if (!file || !(await stat(file)).isFile()) {
        if (href && rel.includes("stylesheet")) throw missingAsset("stylesheet", href, line);
        parts.push(original);
      } else if (rel.includes("stylesheet")) {
        const out = await bundle({ file }, "esm");
        parts.push(`<style>${inlineStyle(out.css)}</style>`);
      } else if (href && rel.includes("icon")) {
        const url = await dataUrl(file);
        parts.push(original.replace(href, () => url));
      }
      continue;
    }
    if (name === "style") {
      const css = inlineStyle(await cssUrls(code, dir));
      parts.push(code && css !== code ? original.replace(code, () => css) : original);
      continue;
    }
    // Replace by attribute position. The name can also appear in alt text or be HTML-escaped.
    let at = start;
    for (const [key, ref] of attrs) {
      if (
        !["src", "poster", "href", "xlink:href"].includes(key) ||
        !ref ||
        /^(?:data:|blob:|#)/i.test(ref.trim())
      )
        continue;
      const pos = positions[key];
      const file = await local(ref);
      if (!pos || !file || !(await stat(file)).isFile()) throw missingAsset(name, ref, line);
      parts.push(html.slice(at, pos.startOffset), `${key}="${await dataUrl(file)}"`);
      at = pos.endOffset;
    }
    parts.push(html.slice(at, end));
  }
  parts.push(html.slice(last));
  if (deferred.length) {
    const rest = parts.pop() ?? "";
    const end = rest.search(/<\/body\s*>/i);
    parts.push(
      end === -1
        ? rest + deferred.join("")
        : rest.slice(0, end) + deferred.join("") + rest.slice(end),
    );
  }
  html = parts.join("");

  // Also embed media in HTML strings (such as innerHTML templates) and inline style="url(...)".
  // One pass each, so a big page is not copied once per picture.
  html = await replaceEach(
    html,
    /<(img|audio|video|source|image|input|track)\b[^>]*>/gi,
    async (m) => {
      let tag = m[0];
      for (const name of ["src", "poster", "href", "xlink:href"]) {
        const value = attrValue(attr(tag, name));
        if (!value || value.startsWith("data:")) continue;
        const file = await local(value);
        if (file) {
          const url = await dataUrl(file);
          tag = tag.replace(value, () => url);
        }
      }
      return tag;
    },
  );
  html = await replaceEach(html, /\bstyle\s*=\s*"([^"]*url\([^"]*)"/gi, async (m) => {
    const css = await cssUrls(m[1] ?? "", dir);
    return css === m[1] ? m[0] : `style="${css.replace(/"/g, "'")}"`;
  });

  // Files the code asks for by name at run time: kept in a table the page looks in first.
  const table: Record<string, string> = {};
  for (const file of await listFiles(dir)) {
    // Code and styles written into the page need no entry; pictures and sounds may be named
    // again by the code (`img.src = "fish.png"`), so they get one even when shown on the page.
    if (file === page || (used.has(file) && INLINED.test(file))) continue;
    const ext = extname(file).toLowerCase();
    if (!MIME[ext] || ext === ".html" || ext === ".htm") continue;
    const rel = posix(relative(dir, file));
    if (!html.includes(rel) && !html.includes(basename(file))) continue;
    if (!(await allowed(file))) continue;
    table[rel] = await dataUrl(file);
  }
  const head = [
    usesReact ? REACT_TAG : "",
    Object.keys(table).length ? `<script>${inlineScript(fileTable(table))}</script>` : "",
  ].join("");
  if (head) {
    const at = /<head\b[^>]*>/i.exec(html);
    if (at)
      html = html.slice(0, at.index + at[0].length) + head + html.slice(at.index + at[0].length);
    else {
      const doctype = /^\s*<!doctype[^<>]*>/i.exec(html)?.[0] ?? "";
      html = `${doctype}${head}${html.slice(doctype.length)}`;
    }
  }
  if (html.length > maxChars) throw tooBig(html.length);
  const title =
    /<title[^<>]{0,200}>([^<]{1,200})<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, " ").trim() ||
    basename(dir);
  return { html, title: title.slice(0, 80), files: used.size };
}

/** `text` with each match of `pattern` (global) replaced by what `fn` gives, in one pass. */
async function replaceEach(
  text: string,
  pattern: RegExp,
  fn: (m: RegExpExecArray) => Promise<string>,
): Promise<string> {
  const out: string[] = [];
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    const at = m.index ?? 0;
    out.push(text.slice(last, at), await fn(m as RegExpExecArray));
    last = at + m[0].length;
  }
  out.push(text.slice(last));
  return out.join("");
}

/** Files under `dir`, a few levels down, leaving out hidden ones and installed packages. */
async function listFiles(dir: string, depth = 0): Promise<string[]> {
  if (depth > 4) return [];
  const out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(p, depth + 1)));
    else if (e.isFile()) out.push(p);
    if (out.length > 2000) break;
  }
  return out;
}

/**
 * Runs first in the page: `fetch`, pictures and sounds given one of the app's own file names get
 * the file from the table instead of the network (which the frame does not have).
 */
function fileTable(table: Record<string, string>): string {
  return `(function(){var F=${JSON.stringify(table)};
function find(u){if(u==null)return null;u=String(u&&u.url||u);if(/^(data|blob|https?|about):/i.test(u))return null;
u=u.split(/[?#]/)[0].replace(/^(\\.\\/)+/,"").replace(/^\\//,"");try{u=decodeURIComponent(u)}catch(e){}
if(F[u])return F[u];var k=Object.keys(F);for(var i=0;i<k.length;i++){if(u.slice(-k[i].length-1)==="/"+k[i])return F[k[i]]}return null}
window.__shipmateFile=find;
var f=window.fetch;window.fetch=function(i,o){var d=find(i);if(d){var c=d.indexOf(","),mime=d.slice(5,d.indexOf(";")),b=atob(d.slice(c+1)),a=new Uint8Array(b.length);
for(var j=0;j<b.length;j++)a[j]=b.charCodeAt(j);return Promise.resolve(new Response(a,{status:200,headers:{"content-type":mime}}))}return f.apply(this,arguments)};
function hook(C,name){if(!C)return;var d=Object.getOwnPropertyDescriptor(C.prototype,name);if(!d||!d.set)return;
Object.defineProperty(C.prototype,name,{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){var x=find(v);d.set.call(this,x||v)}})}
hook(window.HTMLImageElement,"src");hook(window.HTMLMediaElement,"src");hook(window.HTMLSourceElement,"src");
var sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){if(/^(src|href|poster)$/i.test(n)){var x=find(v);if(x)v=x}return sa.call(this,n,v)};
})();`;
}

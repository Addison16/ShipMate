import { Script } from "node:vm";
import {
  BABEL_SRC,
  type ChatApp,
  chatApp,
  FENCE_RE,
  REACT_SRC,
  readFence,
  TAILWIND_SRC,
} from "@shipmate/core";
import { type BuildFailure, build } from "esbuild";
import { SAXParser } from "parse5-sax-parser";

/** A diagnostic the author can act on. Never evaluate a script or resolve a reply's imports. */
export class AppBundleError extends Error {}

export const REACT_MODULES = new Set([
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
]);

/** Parse a classic script as a script, not a module or a function body. */
export function checkScript(code: string, source: string, line = 1) {
  try {
    new Script(code, { filename: "app.js", lineOffset: line - 1 });
  } catch (e) {
    const at = e instanceof Error && /^app\.js:(\d+)/.exec(e.stack ?? "")?.[1];
    throw new AppBundleError(`JavaScript syntax error in ${source} on line ${at || line}.`);
  }
}

async function checkModule(
  code: string,
  loader: "js" | "jsx" | "tsx",
  line: number,
  react = false,
) {
  // stdin only. With bundling off, esbuild reports static imports without opening them.
  try {
    const result = await build({
      stdin: { contents: code, loader, sourcefile: "app" },
      bundle: false,
      write: false,
      metafile: true,
      format: "esm",
      logLevel: "silent",
      jsx: react ? "automatic" : "transform",
    });
    const output = Object.values(result.metafile.outputs)[0];
    if (!output) throw new AppBundleError("Could not inspect the app module.");
    for (const dep of output.imports) {
      if (react && (REACT_MODULES.has(dep.path) || dep.path.endsWith(".css"))) continue;
      throw new AppBundleError(
        `Import "${dep.path.slice(0, 100)}" is unavailable offline. ${react ? "Import only React and include other code in this component." : "Inline the code or bundle the module with publish_app."}`,
      );
    }
    if (
      react &&
      !output.exports.some((name) => name === "default" || name === "App") &&
      !/\b(?:function|class|const|let|var)\s+App\b|\b(?:module\.)?exports\.(?:App|default)\b/.test(
        code,
      )
    ) {
      throw new AppBundleError("Missing React entry point. Export default function App().");
    }
  } catch (error) {
    if (error instanceof AppBundleError) throw error;
    const location = (error as Partial<BuildFailure>).errors?.[0]?.location;
    if (!location) throw new AppBundleError("The module check could not finish.");
    throw new AppBundleError(
      `${loader.toUpperCase()} syntax error on line ${line + location.line - 1}.`,
    );
  }
}

interface PageTag {
  name: string;
  start: number;
  end: number;
  line: number;
  attrs: Map<string, string>;
  positions: Record<string, { startOffset: number; endOffset: number }>;
  code: string;
}

/** Use actual HTML tokens so comments, templates, script strings and JSON are not programs. */
function pageTags(html: string, checkHandlers = true) {
  const parser = new SAXParser({ sourceCodeLocationInfo: true });
  const tags: PageTag[] = [];
  let open: PageTag | undefined;
  let templates = 0;
  parser.on("startTag", ({ tagName: name, attrs, sourceCodeLocation: loc }) => {
    if (name === "template") templates++;
    if (templates || !loc) return;
    // Handler bodies permit return, so parse them inside a function without invoking it.
    if (checkHandlers)
      for (const attr of attrs) {
        if (
          /^on(?:click|input|change|submit|load|error|key(?:down|up)|pointer(?:down|up)|touch(?:start|end))$/.test(
            attr.name,
          )
        ) {
          checkScript(`(function(event){${attr.value}\n})`, attr.name, loc.startLine);
        }
      }
    if (!/^(?:script|style|link|img|audio|video|source|track|image|input)$/.test(name)) return;
    const tag: PageTag = {
      name,
      attrs: new Map(attrs.map((a) => [a.prefix ? `${a.prefix}:${a.name}` : a.name, a.value])),
      // The SAX parser supplies attribute locations on start tags, typed as generic locations.
      positions: (loc as typeof loc & { attrs?: PageTag["positions"] }).attrs ?? {},
      start: loc.startOffset,
      end: loc.endOffset,
      line: loc.endLine,
      code: "",
    };
    if (name === "script" || name === "style") open = tag;
    tags.push(tag);
  });
  parser.on("endTag", ({ tagName, sourceCodeLocation: loc }) => {
    if (tagName === "template" && templates) templates--;
    if (open && open.name === tagName && loc) {
      open.code = html.slice(open.end, loc.startOffset);
      open.end = loc.endOffset;
      open = undefined;
    }
  });
  parser.end(html);
  if (open) throw new AppBundleError(`Missing </${open.name}> after line ${open.line}.`);
  return tags;
}

function builtInScript(src: string) {
  return (
    /^(?:https?:)?\/\//i.test(src) &&
    (REACT_SRC.test(src) || TAILWIND_SRC.test(src) || BABEL_SRC.test(src))
  );
}

export function missingAsset(kind: string, ref: string, line: number) {
  const file = ref.split(/[?#]/, 1)[0]?.slice(0, 100) || "(empty)";
  return new AppBundleError(
    `Missing or unavailable offline ${kind} "${file}" at line ${line}. Include the file in the app or inline it.`,
  );
}

/** Check the original page, before large assets are embedded. File modules go through the bundler. */
export async function checkedPage(html: string, files = false) {
  if (!html.trim()) throw new AppBundleError("The app page is empty.");
  const parts: PageTag[] = [];
  for (const tag of pageTags(html)) {
    const { name, attrs, code, line } = tag;
    const src = attrs.get("src");
    const type = attrs.get("type")?.trim().toLowerCase().split(";", 1)[0] || "";
    if (name === "script") {
      const jsx = type === "text/babel" || type === "text/jsx";
      if (
        type &&
        !jsx &&
        type !== "module" &&
        !/^(?:text|application)\/(?:x-)?(?:java|ecma)script$/.test(type)
      )
        continue;
      if (src !== undefined) {
        if (builtInScript(src)) continue;
        if (!files || !src.trim()) throw missingAsset("script", src, line);
      } else if (jsx) {
        await checkModule(
          code,
          /typescript/i.test(attrs.get("data-presets") ?? "") ? "tsx" : "jsx",
          line,
        );
      } else if (type === "module") {
        if (!files) await checkModule(code, "js", line);
      } else {
        checkScript(code, "the page", line);
      }
    } else if (name === "link") {
      const href = attrs.get("href");
      if (!files && href && /\bstylesheet\b/i.test(attrs.get("rel") ?? ""))
        throw missingAsset("stylesheet", href, line);
    } else if (name !== "style" && !files) {
      for (const key of ["src", "poster", "href", "xlink:href"]) {
        const ref = attrs.get(key);
        if (ref && !/^(?:data:|blob:|#)/i.test(ref.trim())) throw missingAsset(name, ref, line);
      }
    }
    parts.push(tag);
  }
  return parts;
}

export interface ReplyApp {
  app: ChatApp;
  open: boolean;
}

/** Use the chat renderer's fence and app rules on every block, including later versions. */
export function replyApps(text: string) {
  const apps: ReplyApp[] = [];
  if (!text.includes("```") && !text.includes("~~~")) return apps;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; ) {
    const fence = FENCE_RE.exec(lines[i] ?? "");
    if (!fence) {
      i++;
      continue;
    }
    const block = readFence(lines, i, fence);
    i = block.next;
    const app = chatApp(block.lang, block.text);
    if (app) apps.push({ app, open: block.open });
  }
  return apps;
}

/** Return the first actionable problem. A repair may not remove or rename any app. */
export async function appProblem(apps: ReplyApp[], expected = apps) {
  if (
    apps.length !== expected.length ||
    apps.some(
      ({ app }, i) => app.key !== expected[i]?.app.key || app.flavor !== expected[i]?.app.flavor,
    )
  )
    return "The revision changed or dropped an app. Keep all apps and their original titles.";
  for (const [index, { app, open }] of apps.entries()) {
    try {
      if (open) throw new AppBundleError("The app code block is unfinished.");
      if (app.flavor === "html") {
        const tags = await checkedPage(app.text);
        const prior = expected[index]?.app;
        if (
          prior &&
          prior !== app &&
          !tags.some((t) => t.name === "script") &&
          pageTags(prior.text, false).some((t) => t.name === "script")
        ) {
          throw new AppBundleError("The repair removed all app scripts.");
        }
      } else await checkModule(app.text, app.lang === "tsx" ? "tsx" : "jsx", 1, true);
    } catch (e) {
      const reason = e instanceof AppBundleError ? e.message : "The app check could not finish.";
      return `App ${index + 1}: ${reason}`;
    }
  }
}

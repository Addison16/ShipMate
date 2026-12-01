/**
 * The document an app runs in. Like any page from a reply it sits in a locked frame (no
 * same-origin, no network: PAGE_RULES), so everything it needs is put inside it: React and
 * Tailwind when it uses them, its JSX already turned into plain JavaScript, its saved data, and
 * a small helper that saves `localStorage` and shows errors with a "Fix it" button.
 */
import tailwindUrl from "@tailwindcss/browser?url";
import reactKitUrl from "../app-kit/react-kit.ts?worker&url";
import { appSource, type ChatApp } from "./chat-apps.js";
import { PAGE_RULES } from "./side-panel.js";

/** Most a single app may keep in its saved data, in characters. */
export const APP_STORAGE_LIMIT = 512 * 1024;

/** What the frame sends up: its data to save, or an error the person may ask to have fixed. */
export type AppFrameMessage =
  | { type: "shipmate-app:storage"; data: Record<string, string> }
  | { type: "shipmate-app:fix"; error: string };

/** What the page around the frame sends down: hold everything still, or carry on. */
export type AppFrameCommand = { type: "shipmate-app:pause" } | { type: "shipmate-app:resume" };

/**
 * Lets the page around the frame pause the app and start it again where it stopped. While
 * paused, timers and animation frames are held back, the app's clock (`performance.now` and the
 * time animation frames get) stands still, and sound stops. `Date` keeps real time.
 */
const PAUSE_SCRIPT = `(function(){
var paused=false,held=[],dead={},lost=0,since=0;
var st=window.setTimeout,si=window.setInterval,ct=window.clearTimeout,ci=window.clearInterval;
var raf=window.requestAnimationFrame,caf=window.cancelAnimationFrame;
var now=performance.now.bind(performance);
function call(fn,args){if(typeof fn==="function")fn.apply(window,args);else(0,eval)(String(fn))}
// Timeouts are kept here so a pause can stop their clocks: what is left of each wait is
// remembered and counted down again after the pause. Their ids start high, clear of intervals'.
var timers={},next=1e9;
function arm(t,ms){t.due=now()+ms;t.n=st(function(){delete timers[t.id];call(t.fn,t.args)},ms)}
window.setTimeout=function(fn,ms){ms=Math.max(0,+ms||0);
var t={id:next++,fn:fn,args:[].slice.call(arguments,2),left:ms};timers[t.id]=t;if(!paused)arm(t,ms);return t.id};
window.clearTimeout=function(id){var t=timers[id];if(t){ct(t.n);delete timers[id]}else ct(id)};
window.setInterval=function(fn,ms){var args=[].slice.call(arguments,2);
return si(function(){if(!paused)call(fn,args)},ms)};
window.clearInterval=function(id){if(timers[id])window.clearTimeout(id);else ci(id)};
window.requestAnimationFrame=function(fn){
var id=raf(function(t){if(paused)held.push({id:"f"+id,frame:fn});else fn(t-lost)});return id};
window.cancelAnimationFrame=function(id){if(paused)dead["f"+id]=1;caf(id)};
try{performance.now=function(){return (paused?since:now())-lost}}catch(e){}
var sounds=[],stopped=[];
["AudioContext","webkitAudioContext"].forEach(function(n){var C=window[n];if(!C)return;
var W=function(o){var c=new C(o);sounds.push(c);return c};W.prototype=C.prototype;
try{window[n]=W}catch(e){}});
function pause(){if(paused)return;paused=true;since=now();
Object.keys(timers).forEach(function(k){var t=timers[k];ct(t.n);t.left=Math.max(0,t.due-since)});
stopped=[].filter.call(document.querySelectorAll("audio,video"),function(m){return !m.paused});
stopped.forEach(function(m){try{m.pause()}catch(e){}});
sounds.forEach(function(c){try{if(c.state==="running"){c.__held=1;c.suspend()}}catch(e){}});
window.dispatchEvent(new Event("shipmate:pause"))}
function resume(){if(!paused)return;paused=false;lost+=now()-since;
stopped.forEach(function(m){try{var p=m.play();if(p&&p.catch)p.catch(function(){})}catch(e){}});stopped=[];
sounds.forEach(function(c){try{if(c.__held){c.__held=0;c.resume()}}catch(e){}});
var run=held,skip=dead;held=[];dead={};
run.forEach(function(h){if(skip[h.id])return;
raf(function(t){h.frame(t-lost)})});
Object.keys(timers).forEach(function(k){arm(timers[k],timers[k].left)});
window.dispatchEvent(new Event("shipmate:resume"))}
window.addEventListener("message",function(e){if(e.source!==parent||!e.data)return;
if(e.data.type==="shipmate-app:pause")pause();else if(e.data.type==="shipmate-app:resume")resume()});
})();`;

const kitCache = new Map<string, Promise<string>>();
function kit(url: string): Promise<string> {
  let text = kitCache.get(url);
  if (!text) {
    text = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`Could not load ${url} (${r.status})`);
      return r.text();
    });
    text.catch(() => kitCache.delete(url));
    kitCache.set(url, text);
  }
  return text;
}

/** A script's text made safe to sit inside a <script> element. */
const inline = (js: string) => js.replace(/<\/script/gi, "<\\/script");

/**
 * Runs first in the frame. Stands in for `localStorage` (a locked frame has none), passing
 * changes up to be kept on this device, and shows errors over the app with a "Fix it" button.
 */
function helperScript(saved: Record<string, string>, hosted: boolean): string {
  // A hosted app's page puts its saved data in place of the marker (routes/hosted-apps.ts).
  return `(function(){
var data=/*shipmate-data*/${JSON.stringify(saved).replace(/</g, "\\u003c")};
var hosted=${hosted};
var timer=null;
function save(){clearTimeout(timer);timer=setTimeout(function(){parent.postMessage({type:"shipmate-app:storage",data:data},"*")},150)}
function store(keep){
// The methods live on a prototype, so the stand-in's own keys are exactly the saved ones and
// Object.keys(localStorage) or JSON.stringify(localStorage) work as in a browser.
var proto=Object.create(null);
proto.getItem=function(k){k=String(k);return Object.prototype.hasOwnProperty.call(keep,k)?keep[k]:null};
proto.setItem=function(k,v){keep[String(k)]=String(v);if(keep===data)save()};
proto.removeItem=function(k){delete keep[String(k)];if(keep===data)save()};
proto.clear=function(){for(var k in keep)delete keep[k];if(keep===data)save()};
proto.key=function(i){return Object.keys(keep)[i]||null};
Object.defineProperty(proto,"length",{get:function(){return Object.keys(keep).length}});
var s=Object.create(proto);
return new Proxy(s,{get:function(t,p){if(p in proto)return proto[p];return typeof p==="string"?proto.getItem(p):undefined},set:function(t,p,v){proto.setItem(p,v);return true},deleteProperty:function(t,p){proto.removeItem(p);return true},has:function(t,p){return p in proto||Object.prototype.hasOwnProperty.call(keep,p)},ownKeys:function(){return Object.keys(keep)},getOwnPropertyDescriptor:function(t,p){return Object.prototype.hasOwnProperty.call(keep,p)?{value:keep[p],enumerable:true,configurable:true,writable:true}:undefined}})}
try{Object.defineProperty(window,"localStorage",{value:store(data),configurable:true})}catch(e){}
try{Object.defineProperty(window,"sessionStorage",{value:store({}),configurable:true})}catch(e){}
var shown={};
function show(msg){msg=String(msg||"Something went wrong").slice(0,600);if(shown[msg])return;shown[msg]=1;
var go=function(){var bar=document.getElementById("__shipmate_error");
if(!bar){bar=document.createElement("div");bar.id="__shipmate_error";bar.setAttribute("role","alert");
bar.style.cssText="position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;display:flex;gap:8px;align-items:flex-start;padding:10px 12px;border-radius:10px;background:#7f1d1d;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3)";
var t=document.createElement("div");t.style.cssText="flex:1;min-width:0;overflow-wrap:anywhere;max-height:30vh;overflow:auto";bar.appendChild(t);
var fix=document.createElement("button");fix.type="button";fix.textContent="Fix it";fix.style.cssText="flex:none;border:0;border-radius:8px;padding:6px 12px;background:#fff;color:#7f1d1d;font:600 14px system-ui,sans-serif;cursor:pointer";
fix.onclick=function(){parent.postMessage({type:"shipmate-app:fix",error:bar.firstChild.textContent},"*")};if(!hosted)bar.appendChild(fix);
var x=document.createElement("button");x.type="button";x.textContent="\\u00d7";x.setAttribute("aria-label","Hide");x.style.cssText="flex:none;border:0;background:none;color:#fff;font:20px/1 system-ui;cursor:pointer;padding:2px 4px";x.onclick=function(){bar.remove()};bar.appendChild(x);
(document.body||document.documentElement).appendChild(bar)}
bar.firstChild.textContent=bar.firstChild.textContent?bar.firstChild.textContent+"\\n"+msg:msg};
if(document.body)go();else document.addEventListener("DOMContentLoaded",go)}
window.addEventListener("error",function(e){show(e.error&&e.error.message?e.error.message:e.message)});
window.addEventListener("unhandledrejection",function(e){var r=e.reason;show(r&&r.message?r.message:r)});
document.addEventListener("securitypolicyviolation",function(e){var u=e.blockedURI||"";
if(u==="inline"||u==="eval"){show("This app tried to run code in a way apps can't (eval).");return}
show("This app tried to load "+(u||"something")+" from the internet. Apps run offline: everything must be inside the app.")});
window.__shipmateShowError=show;
})();`;
}

const TAILWIND_SRC = /^https?:\/\/(cdn\.tailwindcss\.com|[^/]+\/(npm\/)?@tailwindcss\/browser)/i;
const REACT_SRC =
  /\/(react|react-dom)(@[^/]*)?\/(umd|dist|cjs)\/|\/react(-dom)?\/[\d.]+\/|\/(react|react-dom)(\.production|\.development)/i;
const BABEL_SRC = /babel/i;

/** Class names only Tailwind gives meaning to; a few of them mean the page was written for it. */
const TAILWIND_CLASS =
  /^(?:-?[mp][xytrbl]?-\d|gap-\d|space-[xy]-\d|text-(?:xs|sm|base|lg|\dxl|[a-z]+-\d{2,3})|bg-[a-z]+-\d{2,3}|border-[a-z]+-\d{2,3}|rounded(?:-[a-z0-9]+)?|shadow(?:-[a-z]+)?|font-(?:bold|semibold|medium)|items-center|justify-(?:center|between)|[wh]-(?:\d|full|screen)|min-h-screen|max-w-[a-z0-9]+|grid-cols-\d|(?:sm|md|lg|hover|dark):\S+)$/;

/** Whether a page leans on Tailwind classes without loading Tailwind itself. */
export function usesTailwind(html: string): boolean {
  const seen = new Set<string>();
  for (const m of html.matchAll(/\bclass(?:Name)?\s*=\s*["']([^"']*)["']/gi)) {
    for (const name of (m[1] ?? "").split(/\s+/)) {
      if (TAILWIND_CLASS.test(name)) seen.add(name);
      if (seen.size >= 3) return true;
    }
  }
  return false;
}

type Transform = (code: string, opts: { typescript: boolean; module: boolean }) => string;

let sucrase: Promise<Transform> | null = null;
/** JSX (and TypeScript) to plain JavaScript, loaded only when an app needs it. */
function compiler(): Promise<Transform> {
  sucrase ??= import("sucrase").then(({ transform }) => (code, { typescript, module }) => {
    const transforms: ("jsx" | "typescript" | "imports")[] = ["jsx"];
    if (typescript) transforms.push("typescript");
    if (module) transforms.push("imports");
    return transform(code, {
      transforms,
      jsxRuntime: module ? "automatic" : "classic",
      production: true,
      ...(typescript ? { disableESTransforms: true } : {}),
    }).code;
  });
  return sucrase;
}

/** How a React app starts: its module run with React handed in, then its component shown. */
function reactStart(compiled: string): string {
  return `(function(){
var mods=window.__shipmateModules||{};
function require(n){if(Object.prototype.hasOwnProperty.call(mods,n))return mods[n];
if(/\\.css$/.test(n))return {};
throw new Error('"'+n+'" is not available in apps. Only React is built in; write everything else yourself.')}
var module={exports:{}},exports=module.exports;
(function(require,module,exports,React){
${compiled}
;if(!module.exports.default&&typeof App!=="undefined")module.exports.default=App;
})(require,module,exports,mods.react);
var C=module.exports.default||module.exports.App;
if(!C){window.__shipmateShowError&&window.__shipmateShowError("This app has no component to show. It needs export default function App().");return}
var root=document.getElementById("root");
mods["react-dom/client"].createRoot(root).render(mods.react.createElement(C));
})();`;
}

/** Turns a script's error into the message bar rather than a blank app. */
const guarded = (js: string) =>
  `try{${js}\n}catch(e){window.__shipmateShowError&&window.__shipmateShowError(e&&e.message?e.message:e)}`;

async function reactDocument(app: ChatApp, head: string): Promise<string> {
  const [compile, react, tailwind] = await Promise.all([
    compiler(),
    kit(reactKitUrl),
    kit(tailwindUrl),
  ]);
  let body: string;
  try {
    const compiled = compile(app.text, { typescript: app.lang === "tsx", module: true });
    body = `<script>${inline(guarded(reactStart(compiled)))}</script>`;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    body = `<script>window.__shipmateShowError(${JSON.stringify(`This app's code has a mistake: ${message}`).replace(/</g, "\\u003c")})</script>`;
  }
  return `<!doctype html><html><head>${head}<script>${inline(react)}</script><script>${inline(tailwind)}</script></head><body><div id="root"></div>${body}</body></html>`;
}

/**
 * A page app: CDN script tags for Tailwind, React and Babel (which cannot load in the frame) are
 * swapped for the built-in copies, and `text/babel` scripts are compiled here instead.
 */
async function htmlDocument(app: ChatApp, head: string): Promise<string> {
  const scripts = [...app.text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  const srcOf = (attrs: string) => /\bsrc\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1] ?? "";
  const wantsTailwind =
    scripts.some((m) => TAILWIND_SRC.test(srcOf(m[1] ?? ""))) || usesTailwind(app.text);
  const wantsReact = scripts.some((m) => {
    const src = srcOf(m[1] ?? "");
    return (src && REACT_SRC.test(src)) || /type\s*=\s*["']?text\/babel/i.test(m[1] ?? "");
  });
  const babel = scripts.some((m) => /type\s*=\s*["']?text\/(babel|jsx)/i.test(m[1] ?? ""));
  const [compile, react, tailwind] = await Promise.all([
    babel ? compiler() : null,
    wantsReact ? kit(reactKitUrl) : null,
    wantsTailwind ? kit(tailwindUrl) : null,
  ]);
  let text = app.text.replace(
    /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
    (whole, attrs, code) => {
      const a = String(attrs);
      const src = srcOf(a);
      if (src && (TAILWIND_SRC.test(src) || REACT_SRC.test(src) || BABEL_SRC.test(src))) return "";
      if (compile && /type\s*=\s*["']?text\/(babel|jsx)/i.test(a)) {
        const typescript = /data-presets\s*=\s*["'][^"']*typescript/i.test(a);
        try {
          return `<script>${inline(guarded(compile(String(code), { typescript, module: false })))}</script>`;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          return `<script>window.__shipmateShowError(${JSON.stringify(`This app's code has a mistake: ${message}`).replace(/</g, "\\u003c")})</script>`;
        }
      }
      return whole;
    },
  );
  const kits =
    (react ? `<script>${inline(react)}</script>` : "") +
    (tailwind ? `<script>${inline(tailwind)}</script>` : "");
  // Straight after the doctype, before any tag the page wrote: the browser opens the head for
  // it there, so the rules and the helper are in force before the page's first script.
  const doctype = /^\s*<!doctype[^<>]*>/i.exec(text)?.[0] ?? "";
  text = text.slice(doctype.length);
  return `${doctype || "<!doctype html>"}${head}${kits}${text}`;
}

/**
 * The whole document an app runs in, with `saved` as its `localStorage`. `hosted`: for the app's
 * own address, where nobody can ask for a fix and its page fills in the saved data.
 */
export async function appFrameDocument(
  app: ChatApp,
  saved: Record<string, string>,
  { hosted = false }: { hosted?: boolean } = {},
): Promise<string> {
  if (app.source) app = { ...app, text: await appSource(app) };
  const head =
    `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PAGE_RULES}">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<script>${inline(helperScript(hosted ? {} : saved, hosted))}</script>` +
    (hosted ? "" : `<script>${inline(PAUSE_SCRIPT)}</script>`);
  return app.flavor === "react" ? reactDocument(app, head) : htmlDocument(app, head);
}

/** Where an app's saved data is kept in this browser: one place per chat and app. */
export const appStorageKey = (chatId: string, appKey: string) => `shipmate.app.${chatId}.${appKey}`;

export function readAppStorage(chatId: string, appKey: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(appStorageKey(chatId, appKey));
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (e): e is [string, string] => typeof e[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

/** Keeps what an app saved, if it is a plain map of strings within the limit. */
export function writeAppStorage(chatId: string, appKey: string, data: unknown): boolean {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const entries = Object.entries(data as Record<string, unknown>);
  if (!entries.every(([, v]) => typeof v === "string")) return false;
  const json = JSON.stringify(Object.fromEntries(entries));
  if (json.length > APP_STORAGE_LIMIT) return false;
  try {
    localStorage.setItem(appStorageKey(chatId, appKey), json);
    return true;
  } catch {
    return false;
  }
}

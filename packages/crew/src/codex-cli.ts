/**
 * The `codex-cli` crew backend: runs the unmodified official `codex` binary (`codex exec --json`)
 * and translates its JSONL events into the same events the Claude Code backend emits.
 *
 * What this module deliberately does NOT do: read, copy, store or forward the ChatGPT login.
 * The user signs the CLI in themselves (`codex login --device-auth` once) and the CLI keeps and
 * refreshes its own login in CODEX_HOME. Discovery asks the CLI for its model catalog without sending a prompt.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, sep } from "node:path";
import type { CodexCliSettings } from "@shipmate/core";
import { type ClaudeCliEvent, childEnv, safeListener } from "./claude-cli.js";

/** The binary Shipmate runs: `SHIPMATE_CODEX_BIN` when set (tests, custom installs), else `codex`. */
export function codexCliBin(env: NodeJS.ProcessEnv = process.env): string {
  return env.SHIPMATE_CODEX_BIN?.trim() || "codex";
}

/** Where the CLI keeps its own login and sessions (the image sets /data/codex). */
export function codexHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.CODEX_HOME?.trim() || `${env.HOME ?? "~"}/.codex`;
}

/** The command that signs Codex in on a server (no browser needed). */
export const CODEX_SIGN_IN_COMMAND = "docker exec -it shipmate codex login --device-auth";

export const CODEX_SIGN_IN_HINT = `Sign in once with your own ChatGPT account: run \`${CODEX_SIGN_IN_COMMAND}\` and follow the link it shows.`;

/** The environment variable that carries the per-turn token for Shipmate's own tools. */
export const CODEX_MCP_TOKEN_ENV = "CODEX_SHIPMATE_MCP_TOKEN";

export class CodexCliMissingError extends Error {
  constructor(bin: string) {
    super(
      `The Codex CLI (\`${bin}\`) is not installed on this server. Install it with \`npm install -g @openai/codex\` (the Shipmate image includes it), or switch this crew member's engine to Shipmate.`,
    );
    this.name = "CodexCliMissingError";
  }
}

export type CodexCliEvent = ClaudeCliEvent;

export interface CodexCliUsage {
  input: number;
  output: number;
  cacheRead: number;
}

export interface CodexCliResult {
  /** The CLI's thread id; pass it as `resume` to continue the conversation. */
  sessionId: string | null;
  /** The final reply text. */
  text: string;
  isError: boolean;
  error: string | null;
  usage: CodexCliUsage;
  /** Files of pictures Codex made this turn, when its events name them. */
  images: string[];
  aborted: boolean;
}

export interface CodexCliRunOptions {
  /** The crew member's working directory. */
  cwd: string;
  prompt: string;
  /** Sent as Codex's developer instructions: CREW.md plus Shipmate context. */
  instructions?: string;
  /** Continue this Codex thread (a conversation resuming). */
  resume?: string;
  /** The model id (without `codex/`); the CLI's own default when unset. */
  model?: string;
  settings?: Partial<CodexCliSettings>;
  /** Shipmate's per-turn tool server (streamable HTTP, bearer token). */
  mcp?: { url: string; token: string };
  /**
   * Skip Codex's own sandbox (`danger-full-access`), for hosts where it cannot start (see
   * codexSandboxWorks). The caller isolates the run another way, e.g. with `runAs`.
   */
  unsandboxed?: boolean;
  disableNativeWeb?: boolean;
  /** Run the CLI as this Linux user (Shipmate itself runs as root in Docker). */
  runAs?: { uid: number; gid: number };
  /** Defaults to codexCliBin(). */
  bin?: string;
  /** Defaults to process.env without Shipmate's own secrets. */
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  onEvent?: (event: CodexCliEvent) => void;
}

/** A TOML string value for `-c key=value` (JSON strings are valid TOML basic strings). */
const toml = (s: string) => JSON.stringify(s);

/** The permission profile Shipmate gives Codex (see codexCliArgs). */
export const CODEX_PERMISSION_PROFILE = "shipmate";

/**
 * The command line for one turn. The prompt goes to stdin (`-`), never into argv.
 *
 * Codex's plain `read-only` and `workspace-write` sandboxes still read any file on disk, which
 * here includes Shipmate's data (other people's chats, files and sign-ins). So those two run
 * on a permission profile instead: system folders (`:minimal`) and Node's install read-only, and
 * only the crew member's own folder readable (or writable). `danger-full-access` is as named.
 */
export function codexCliArgs(
  options: Pick<
    CodexCliRunOptions,
    | "cwd"
    | "instructions"
    | "resume"
    | "model"
    | "settings"
    | "mcp"
    | "unsandboxed"
    | "disableNativeWeb"
  > & {
    /** More folders Codex may read, e.g. where the codex binary is installed. */
    readable?: string[];
  },
): string[] {
  const args = ["exec", "--json", "--skip-git-repo-check"];
  if (options.disableNativeWeb) args.push("-c", 'web_search="disabled"');
  const sandbox = options.unsandboxed
    ? "danger-full-access"
    : (options.settings?.sandbox ?? "read-only");
  if (sandbox === "danger-full-access") args.push("--sandbox", sandbox);
  else {
    const folders: Record<string, string> = {
      ":minimal": "read",
      // Node (and the codex package installed with it), e.g. /usr/local.
      [dirname(dirname(process.execPath))]: "read",
      ...Object.fromEntries((options.readable ?? []).map((dir) => [dir, "read"])),
      [options.cwd]: sandbox === "workspace-write" ? "write" : "read",
    };
    const table = Object.entries(folders)
      .map(([path, access]) => `${toml(path)}=${toml(access)}`)
      .join(",");
    args.push(
      "-c",
      `default_permissions=${toml(CODEX_PERMISSION_PROFILE)}`,
      "-c",
      `permissions.${CODEX_PERMISSION_PROFILE}.filesystem={${table}}`,
    );
  }
  if (options.model) args.push("--model", options.model);
  if (options.instructions) {
    args.push("-c", `developer_instructions=${toml(options.instructions)}`);
  }
  if (options.mcp) {
    args.push(
      "-c",
      `mcp_servers.shipmate.url=${toml(options.mcp.url)}`,
      "-c",
      `mcp_servers.shipmate.bearer_token_env_var=${toml(CODEX_MCP_TOKEN_ENV)}`,
      // Shipmate's own approval gate decides on these calls; nobody can answer Codex's prompts.
      "-c",
      `mcp_servers.shipmate.default_tools_approval_mode=${toml("approve")}`,
    );
  }
  if (options.resume) args.push("resume", options.resume);
  args.push("-");
  return args;
}

/**
 * The node_modules folder the codex binary lives in (its native build is a sibling package), or
 * the binary's own folder; null when it is not found.
 */
export function codexInstallDir(bin: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const candidates = isAbsolute(bin)
    ? [bin]
    : (env.PATH ?? "")
        .split(delimiter)
        .filter(Boolean)
        .map((dir) => join(dir, bin));
  for (const candidate of candidates) {
    let real: string;
    try {
      real = realpathSync(candidate);
    } catch {
      continue;
    }
    const at = real.lastIndexOf(`${sep}node_modules${sep}`);
    return at >= 0 ? real.slice(0, at + "/node_modules".length) : dirname(real);
  }
  return null;
}

/** Run one turn. Resolves with the result; rejects only when the CLI cannot be started at all. */
export async function runCodexCli(options: CodexCliRunOptions): Promise<CodexCliResult> {
  const first = await runOnce(options);
  // A thread the CLI no longer has (CODEX_HOME reset): start a fresh one instead.
  if (
    options.resume &&
    first.isError &&
    !first.aborted &&
    /no rollout found|thread\/resume failed|session.*not found/i.test(first.error ?? "")
  ) {
    const { resume: _drop, ...fresh } = options;
    return runOnce(fresh);
  }
  return first;
}

function runOnce(options: CodexCliRunOptions): Promise<CodexCliResult> {
  const bin = options.bin ?? codexCliBin();
  const emit = safeListener(options.onEvent);
  const result: CodexCliResult = {
    sessionId: null,
    text: "",
    isError: false,
    error: null,
    usage: { input: 0, output: 0, cacheRead: 0 },
    images: [],
    aborted: false,
  };

  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      resolve({ ...result, aborted: true, isError: true });
      return;
    }
    let child: ChildProcess;
    try {
      const env = { ...(options.env ?? childEnv()) };
      if (options.mcp) env[CODEX_MCP_TOKEN_ENV] = options.mcp.token;
      // Codex's sandbox starts the codex binary again inside it, so its install must be readable.
      const readable = [codexInstallDir(bin, env)].filter((d): d is string => !!d);
      child = spawn(bin, codexCliArgs({ ...options, readable }), {
        cwd: options.cwd,
        env,
        ...(options.runAs ? { uid: options.runAs.uid, gid: options.runAs.gid } : {}),
        stdio: ["pipe", "pipe", "pipe"],
        // Its own process group, so cancelling also stops the commands it started.
        detached: process.platform !== "win32",
      });
    } catch (err) {
      reject(isMissing(err) ? new CodexCliMissingError(bin) : err);
      return;
    }

    const parser = new EventParser(emit);
    let stderr = "";
    let buffer = "";
    let killTimer: NodeJS.Timeout | undefined;

    const kill = () => {
      result.aborted = true;
      signalTree(child, "SIGTERM");
      killTimer = setTimeout(() => signalTree(child, "SIGKILL"), 3000);
      killTimer.unref?.();
    };
    options.signal?.addEventListener("abort", kill, { once: true });

    const handle = (line: string) => {
      const msg = parseLine(line);
      if (msg) parser.feed(msg);
    };

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buffer += chunk;
      let nl = buffer.indexOf("\n");
      while (nl >= 0) {
        handle(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf("\n");
      }
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    child.stdin?.on("error", () => {});

    child.on("error", (err) => {
      options.signal?.removeEventListener("abort", kill);
      clearTimeout(killTimer);
      if (isMissing(err)) reject(new CodexCliMissingError(bin));
      else reject(err);
    });
    child.on("close", (code, signal) => {
      options.signal?.removeEventListener("abort", kill);
      clearTimeout(killTimer);
      if (buffer.trim()) handle(buffer);
      result.sessionId = parser.threadId;
      result.text = parser.text.trim();
      result.usage = parser.usage;
      result.images = [...parser.images];
      if (result.aborted) {
        result.isError = true;
        result.error = null;
      } else if (parser.failed || !parser.completed) {
        result.isError = true;
        const why = stderr
          .split("\n")
          .filter((l) => l.trim() && !/^WARNING:|^\d{4}-\d\d-\d\dT.*\b(WARN|INFO|DEBUG)\b/.test(l))
          .slice(-5)
          .join("\n");
        result.error =
          parser.failed ??
          (why.trim() ||
            parser.lastError ||
            `the Codex CLI exited ${signal ? `on ${signal}` : `with code ${code}`} without a reply`);
      }
      if (
        result.isError &&
        result.error &&
        /401|unauthorized|log ?in|logged in|auth|api key|credential/i.test(result.error)
      ) {
        result.error = `${result.error}\n\n${CODEX_SIGN_IN_HINT}`;
      }
      resolve(result);
    });

    child.stdin?.end(options.prompt);
  });
}

type Json = Record<string, unknown>;

function parseLine(line: string): Json | null {
  const t = line.trim();
  if (!t.startsWith("{")) return null;
  try {
    const v = JSON.parse(t) as unknown;
    return v && typeof v === "object" ? (v as Json) : null;
  } catch {
    return null;
  }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Turns `codex exec --json` events into CodexCliEvents. Codex sends whole items, not deltas:
 * each finished agent message is one text event, and commands, file changes, web searches and
 * MCP tool calls show as tools.
 */
export class EventParser {
  threadId: string | null = null;
  text = "";
  usage: CodexCliUsage = { input: 0, output: 0, cacheRead: 0 };
  completed = false;
  /** The turn.failed message, when the turn failed. */
  failed: string | null = null;
  /** The last top-level error event (retries, warnings). */
  lastError: string | null = null;
  /** Saved files of pictures made with Codex's built-in image tool. */
  images = new Set<string>();
  #started = new Set<string>();

  constructor(private readonly emit: (e: CodexCliEvent) => void) {}

  feed(msg: Json) {
    switch (msg.type) {
      case "thread.started":
        if (typeof msg.thread_id === "string") {
          this.threadId = msg.thread_id;
          this.emit({ type: "init", sessionId: msg.thread_id, model: null });
        }
        break;
      case "turn.completed": {
        this.completed = true;
        const u = (msg.usage ?? {}) as Json;
        // Codex counts cached input inside input_tokens.
        const cached = num(u.cached_input_tokens);
        this.usage = {
          input: this.usage.input + Math.max(0, num(u.input_tokens) - cached),
          output: this.usage.output + num(u.output_tokens),
          cacheRead: this.usage.cacheRead + cached,
        };
        break;
      }
      case "turn.failed":
        this.failed = str((msg.error as Json | undefined)?.message) || "the Codex turn failed";
        break;
      case "error":
        this.lastError = str(msg.message) || this.lastError;
        break;
      case "item.started":
      case "item.updated":
      case "item.completed":
        this.#item(msg.type, (msg.item ?? {}) as Json);
        break;
    }
  }

  #item(phase: string, item: Json) {
    const id = str(item.id);
    const type = str(item.type);
    const saved = str(item.saved_path) || str(item.savedPath);
    if (saved && /image/.test(type)) this.images.add(saved);
    if (type === "agent_message") {
      if (phase !== "item.completed") return;
      const t = str(item.text);
      if (!t) return;
      const joined = this.text ? `\n\n${t}` : t;
      this.text += joined;
      this.emit({ type: "text", text: joined });
      return;
    }
    const tool = toolOf(type, item);
    if (!tool || !id) return;
    if (!this.#started.has(id)) {
      this.#started.add(id);
      this.emit({ type: "tool_start", id, name: tool.name, input: tool.input });
    }
    if (phase === "item.completed") {
      this.emit({
        type: "tool_end",
        id,
        name: tool.name,
        output: tool.output,
        isError: tool.isError,
      });
    }
  }
}

function toolOf(
  type: string,
  item: Json,
): { name: string; input: unknown; output: unknown; isError: boolean } | null {
  const failed = str(item.status) === "failed";
  switch (type) {
    case "command_execution":
      return {
        name: "bash",
        input: { command: str(item.command) },
        output: str(item.aggregated_output),
        isError: failed || (typeof item.exit_code === "number" && item.exit_code !== 0),
      };
    case "file_change":
      return {
        name: "edit",
        input: {
          files: Array.isArray(item.changes)
            ? item.changes.map((c) => str((c as Json | null)?.path)).filter(Boolean)
            : [],
        },
        output: str(item.status),
        isError: failed,
      };
    case "web_search":
      return { name: "web_search", input: { query: str(item.query) }, output: "", isError: false };
    case "mcp_tool_call": {
      const error = (item.error as Json | null | undefined)?.message;
      const result = item.result as Json | null | undefined;
      return {
        name: `mcp__${str(item.server)}__${str(item.tool)}`,
        input: item.arguments ?? {},
        output: typeof error === "string" ? error : (result?.content ?? null),
        isError: failed || typeof error === "string",
      };
    }
    default:
      return null;
  }
}

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

function signalTree(child: ChildProcess, sig: NodeJS.Signals) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (child.pid && process.platform !== "win32") process.kill(-child.pid, sig);
    else child.kill(sig);
  } catch {
    try {
      child.kill(sig);
    } catch {
      // already gone
    }
  }
}

// ---------- sandbox ----------

/**
 * Codex's sandbox on Linux is bubblewrap, which needs user namespaces. Docker's default security
 * profile (and some kernels) refuse those, and then every turn fails with "bwrap: No permissions
 * to create a new namespace".
 */
export const CODEX_SANDBOX_ERROR = /bwrap|create (a )?new namespace|fs sandbox helper failed/i;

/**
 * Whether Codex's own sandbox starts here: runs `true` inside it with Shipmate's profile. Only
 * the known namespace failure counts as "no"; any other failure (a timeout, an odd CLI version)
 * keeps the sandbox on, so a hiccup never turns it off.
 */
export async function codexSandboxWorks(
  options: { bin?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Promise<boolean> {
  const bin = options.bin ?? codexCliBin(options.env);
  const run = await capture(
    bin,
    [
      "sandbox",
      "-c",
      `default_permissions=${toml(CODEX_PERMISSION_PROFILE)}`,
      "-c",
      `permissions.${CODEX_PERMISSION_PROFILE}.filesystem={${toml(":minimal")}=${toml("read")}}`,
      "--",
      "true",
    ],
    options.env ?? childEnv(),
    options.timeoutMs ?? 30_000,
  );
  return run.code === 0 || !CODEX_SANDBOX_ERROR.test(run.output);
}

// ---------- status ----------

export interface CodexCliStatus {
  installed: boolean;
  version: string | null;
  /** From `codex login status` (its exit code and wording); credentials are never read. */
  signedIn: boolean;
  authMethod: "chatgpt" | "api_key" | null;
  bin: string;
  configDir: string;
}

/** Installed client version for plan discovery, independent of the CLI login. */
export async function codexCliVersion(): Promise<string | undefined> {
  const result = await capture(codexCliBin(), ["--version"], childEnv(), 2500);
  return result.code === 0 ? /\b(\d+\.\d+\.\d+)\b/.exec(result.output)?.[1] : undefined;
}

/** Ask the CLI for its version and whether it is signed in. Never opens its credential files. */
export async function codexCliStatus(
  options: { bin?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Promise<CodexCliStatus> {
  const bin = options.bin ?? codexCliBin(options.env);
  const env = options.env ?? childEnv();
  const base = { bin, configDir: codexHome(options.env) };
  const timeoutMs = options.timeoutMs ?? 15_000;
  const version = await capture(bin, ["--version"], env, timeoutMs);
  if (version.missing) {
    return { ...base, installed: false, version: null, signedIn: false, authMethod: null };
  }
  const login = await capture(bin, ["login", "status"], env, timeoutMs);
  const said = login.output.toLowerCase();
  const signedIn = login.code === 0 && !said.includes("not logged in");
  const authMethod = !signedIn
    ? null
    : said.includes("chatgpt")
      ? ("chatgpt" as const)
      : said.includes("api key")
        ? ("api_key" as const)
        : null;
  const v = /(\d+\.\d+\.\d+[^\s]*)/.exec(version.output);
  return {
    ...base,
    installed: version.code === 0 || !!v,
    version: v?.[1] ?? (version.output.trim() || null),
    signedIn,
    authMethod,
  };
}

function capture(
  bin: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<{ code: number | null; output: string; missing: boolean }> {
  return new Promise((resolve) => {
    let output = "";
    let child: ChildProcess;
    try {
      child = spawn(bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      resolve({ code: null, output: "", missing: isMissing(err) });
      return;
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    timer.unref?.();
    // `codex login status` writes to stderr on some versions.
    const add = (c: string) => {
      output = (output + c).slice(0, 20_000);
    };
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", add);
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", add);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: null, output, missing: isMissing(err) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output, missing: false });
    });
  });
}

// ---------- plan limits ----------

/** One window of a ChatGPT plan's Codex limit (`primary` or `secondary` in the app server). */
export interface CodexLimitWindow {
  /** 0 to 100. */
  usedPercent: number;
  /** How long the window is, in minutes (300 = five hours); null when not given. */
  windowMinutes: number | null;
  /** When it resets, as epoch milliseconds; null when not given. */
  resetsAt: number | null;
}

export interface CodexRateLimits {
  name: string | null;
  primary: CodexLimitWindow | null;
  secondary: CodexLimitWindow | null;
}

/**
 * Asks the official Codex CLI how much of the ChatGPT plan's limit is used, through its app
 * server's `account/rateLimits/read` (https://learn.chatgpt.com/docs/app-server). It reads the
 * account's own figures and sends no prompt, so it uses none of the limit. Shipmate calls it only
 * when someone opens the limits view or taps Check, never on a timer.
 */
export async function codexRateLimits(
  options: CodexAppServerOptions = {},
): Promise<CodexRateLimits> {
  const [result] = await codexAppServer([{ method: "account/rateLimits/read" }], options);
  return parseRateLimits(((result ?? {}) as Json).rateLimits);
}

/** One model the signed-in Codex CLI offers in its own picker (`model/list`). */
export interface CodexListedModel {
  id: string;
  name: string;
  /** Codex's recommended default. */
  isDefault: boolean;
  /** Whether it takes pictures (`inputModalities`; missing means text and image). */
  image: boolean;
}

/**
 * The models the signed-in Codex CLI offers, in its own order, through its app server's
 * `model/list` (https://learn.chatgpt.com/docs/app-server). Codex reads them from OpenAI for
 * the account, so a new model shows up here without a Shipmate update. Sends no prompt.
 */
export async function codexModelList(
  options: CodexAppServerOptions = {},
): Promise<CodexListedModel[]> {
  const out: CodexListedModel[] = [];
  let cursor: string | null = null;
  // A few pages at most; the picker list is short.
  for (let page = 0; page < 5; page++) {
    const [result] = await codexAppServer(
      [
        {
          method: "model/list",
          params: { limit: 50, includeHidden: false, ...(cursor ? { cursor } : {}) },
        },
      ],
      options,
    );
    const r = (result ?? {}) as Json;
    out.push(...parseModelList(r.data));
    cursor = typeof r.nextCursor === "string" && r.nextCursor ? r.nextCursor : null;
    if (!cursor) break;
  }
  return out;
}

/** The `data` array of `model/list`. Hidden entries and ones without an id are left out. */
export function parseModelList(raw: unknown): CodexListedModel[] {
  if (!Array.isArray(raw)) return [];
  const out: CodexListedModel[] = [];
  for (const m of raw) {
    if (!m || typeof m !== "object") continue;
    const o = m as Json;
    const id =
      typeof o.model === "string" && o.model ? o.model : typeof o.id === "string" ? o.id : "";
    if (!id || o.hidden === true) continue;
    const modalities = Array.isArray(o.inputModalities) ? o.inputModalities : ["text", "image"];
    out.push({
      id,
      name: typeof o.displayName === "string" && o.displayName ? o.displayName : id,
      isDefault: o.isDefault === true,
      image: modalities.includes("image"),
    });
  }
  return out;
}

export interface CodexAppServerOptions {
  bin?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  version?: string;
}

/**
 * Starts `codex app-server`, says hello, sends `calls` one after another and returns their
 * results in order. Any error answer rejects with Codex's own message.
 */
function codexAppServer(
  calls: Array<{ method: string; params?: Json }>,
  options: CodexAppServerOptions,
): Promise<unknown[]> {
  const bin = options.bin ?? codexCliBin(options.env);
  const env = options.env ?? childEnv();
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(bin, ["app-server"], { env, stdio: ["pipe", "pipe", "pipe"] });
      // Codex can exit before reading; a write to its closed stdin must not crash Shipmate.
      child.stdin?.on("error", () => {});
    } catch (err) {
      reject(isMissing(err) ? new CodexCliMissingError(bin) : err);
      return;
    }
    let done = false;
    let buffer = "";
    let stderr = "";
    const results: unknown[] = [];
    const finish = (err: Error | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdin?.end();
      child.kill("SIGTERM");
      if (err) reject(err);
      else resolve(results);
    };
    const timer = setTimeout(
      () => finish(new Error("Codex did not answer in time.")),
      options.timeoutMs ?? 20_000,
    );
    timer.unref?.();
    const send = (msg: Json) => child.stdin?.write(`${JSON.stringify(msg)}\n`);
    const call = (i: number) => {
      const c = calls[i];
      if (!c) return finish(null);
      send({ method: c.method, id: i + 1, ...(c.params ? { params: c.params } : {}) });
    };
    child.on("error", (err) =>
      finish(isMissing(err) ? new CodexCliMissingError(bin) : (err as Error)),
    );
    child.on("close", () =>
      finish(new Error(stderr.trim().split("\n").pop() || "Codex stopped before answering.")),
    );
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (c: string) => {
      stderr = (stderr + c).slice(-4000);
    });
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buffer += chunk;
      let nl = buffer.indexOf("\n");
      while (nl >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf("\n");
        let msg: Json;
        try {
          msg = JSON.parse(line) as Json;
        } catch {
          continue;
        }
        if (typeof msg.id !== "number") continue;
        if (msg.error) {
          finish(new Error(errorText(msg.error)));
          return;
        }
        if (msg.id === 0) {
          send({ method: "initialized" });
          call(0);
        } else if (msg.id >= 1 && msg.id <= calls.length) {
          results[msg.id - 1] = msg.result;
          call(msg.id);
        }
      }
    });
    send({
      method: "initialize",
      id: 0,
      params: {
        clientInfo: { name: "shipmate", title: "Shipmate", version: options.version ?? "0" },
      },
    });
  });
}

function errorText(error: unknown): string {
  const m = (error as Json | null)?.message;
  return typeof m === "string" && m ? m : "Codex could not answer.";
}

/** The `rateLimits` object of `account/rateLimits/read`. */
export function parseRateLimits(raw: unknown): CodexRateLimits {
  const r = (raw && typeof raw === "object" ? raw : {}) as Json;
  const window = (w: unknown): CodexLimitWindow | null => {
    if (!w || typeof w !== "object") return null;
    const o = w as Json;
    if (typeof o.usedPercent !== "number") return null;
    const resets = typeof o.resetsAt === "number" && o.resetsAt > 0 ? o.resetsAt : null;
    return {
      usedPercent: Math.max(0, Math.min(100, o.usedPercent)),
      windowMinutes: typeof o.windowDurationMins === "number" ? o.windowDurationMins : null,
      // The app server gives Unix seconds.
      resetsAt: resets === null ? null : resets < 1e12 ? resets * 1000 : resets,
    };
  };
  return {
    name: typeof r.limitName === "string" ? r.limitName : null,
    primary: window(r.primary),
    secondary: window(r.secondary),
  };
}

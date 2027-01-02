import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Api, Model, Usage } from "@earendil-works/pi-ai";
import {
  CODEX_PROVIDER,
  CURSOR_PROVIDER,
  DEFAULT_MODEL,
  GEMINI_PROVIDER,
  type ServerEvent,
} from "@shipmate/core";
import {
  type ClaudeCliEvent,
  type ClaudeRateLimit,
  type CrewFolder,
  claudeCliBilling,
  runClaudeCli,
  splitModelRef,
} from "@shipmate/crew";
import { conversations, type Db } from "@shipmate/db";
import { eq } from "drizzle-orm";
import { HttpError, type UserRow } from "./auth.js";
import { CLI_MCP_SERVER } from "./cli-mcp.js";
import { isClaudeLimitReply, UsageLimitError } from "./model-fallback.js";
import type { Billing, UsageContext } from "./services/usage.js";
import { summarize } from "./summarize.js";

type ConversationRow = typeof conversations.$inferSelect;

/** Key under conversations.session_files that holds a crew member's CLI session id. */
export const cliSessionKey = (slug: string) => `claude-cli:${slug}`;

/** The folder the CLI works in, inside the crew folder but away from memory/ and sessions/. */
export const CLI_WORKDIR = "cli-workspace";

/** The Bridge's open reply bubble (structurally the same as its own Stream). */
export interface CliStream {
  id: string;
  text: string;
}

export interface CliTurnInput {
  webVpn?: boolean;
  /** The same user-scoped index for each CLI, prepared by the Bridge. */
  memoryIndex: string;
  user: UserRow;
  conv: ConversationRow;
  folder: CrewFolder;
  prompt: string;
  /**
   * The open reply bubble. A getter: when the Captain delegates, the Bridge closes its bubble
   * and opens a fresh one for the rest of the Captain's answer.
   */
  stream: () => CliStream;
  usage: UsageContext;
  /** `--mcp-config` for Shipmate's own tools this turn (see cli-mcp.ts); none when unset. */
  mcpConfig?: string;
  /** `--settings` JSON: the approval hook for the crew member's installed MCP servers. */
  settingsJson?: string;
  /** Ids of the crew member's MCP servers running this turn (their tools are allowed). */
  mcpServers?: string[];
  /** Extra system prompt sections (the Captain's crew roster, how to answer a consult). */
  context?: string[];
  /**
   * The Shipyard workspace of a project conversation. The CLI then works in that folder with its
   * own file tools, and runs shell commands only through Shipmate's sandboxed `bash` tool (served
   * with the rest of Shipmate's tools, see the Bridge's #cliTools).
   */
  workspace?: { dir: string; prompt: string };
  /**
   * The full-access coordinator outside a project: the other crew files it may reach. Its own
   * shell is turned off and commands go through Shipmate's `bash` tool (a limited user).
   */
  fullAccess?: FullAccessFiles;
  /** A one-off answer (the Captain answering a crew question): no resume, nothing stored. */
  oneOff?: boolean;
  emit: (event: ServerEvent) => void;
  /** How full the chat's context is and the plan's limit, as the CLI reported them this run. */
  onMeter?: (m: {
    context: { tokens: number; window: number } | null;
    rateLimit: ClaudeRateLimit | null;
    subscription: boolean;
    model: string;
  }) => void;
  /** The Bridge's usage writer: the turn waits for it before ending (cap checks stay exact). */
  record: (
    ctx: UsageContext,
    model: Model<Api>,
    usage: Usage,
    durationMs?: number,
    billing?: Billing,
  ) => void;
}

/**
 * Runs turns of `claude-code-cli` crew members for the Bridge (see packages/crew claude-cli.ts).
 *
 * Approvals: the CLI's own tool calls cannot be routed through Shipmate's approval cards, so the
 * crew member's `cli.permissionMode` (default `dontAsk`) and `cli.allowedTools` decide what it may
 * do; with the defaults, anything beyond reading files in its own folder is refused. Caps are
 * checked by the Bridge before the turn, and the CLI's reported cost is recorded afterwards like
 * any other turn. In a Shipyard workspace its own shell is turned off and commands go through
 * Shipmate's sandboxed `bash` tool instead (see workspaceCliTools).
 */
export class ClaudeCliTurns {
  #running = new Map<string, Set<AbortController>>();

  constructor(private readonly db: Db) {}

  /** Stop every CLI run in this conversation (kills the processes). */
  abort(conversationId: string) {
    for (const c of this.#running.get(conversationId) ?? []) c.abort();
  }

  isRunning(conversationId: string): boolean {
    return (this.#running.get(conversationId)?.size ?? 0) > 0;
  }

  async turn(input: CliTurnInput): Promise<string> {
    const { conv, folder, emit, workspace } = input;
    // Without Shipmate's tools there is no sandboxed shell, and its own would run on the host. A
    // one-off answer (the Captain answering a crew question) does no project work.
    if (conv.projectId && !input.oneOff && (!workspace || input.mcpConfig === undefined)) {
      throw new HttpError(
        503,
        `${folder.manifest.name} runs on Claude Code, which needs Shipmate's sandboxed tools for Shipyard work, and they are not available right now. Try again in a moment.`,
      );
    }
    const cwd = workspace?.dir ?? join(folder.dir, CLI_WORKDIR);
    mkdirSync(cwd, { recursive: true });
    const key = cliSessionKey(folder.slug);
    const resume = input.oneOff ? undefined : conv.sessionFiles[key];
    const own = folder.manifest.cli ?? {
      allowedTools: [],
      permissionMode: "dontAsk" as const,
    };
    // Full access needs Shipmate's tools: without them there is no shell that isn't root's.
    const full = !workspace && input.mcpConfig !== undefined ? input.fullAccess : undefined;
    const settings = full
      ? {
          ...own,
          // Every rule below, and nothing that reaches past them (a hook enforces the same).
          permissionMode: "dontAsk" as const,
          allowedTools: fullAccessCliTools(cwd, full, input.mcpServers),
        }
      : workspace
        ? {
            ...own,
            // "Allow all tools" would let it change files outside the project; the rules below
            // already allow everything the project work needs.
            permissionMode: "dontAsk" as const,
            allowedTools: workspaceCliTools(
              workspace.dir,
              own.allowedTools,
              folder.manifest.helpers,
              input.mcpServers,
            ),
          }
        : {
            ...own,
            allowedTools: cliAllowedTools(
              folder.dir,
              own.allowedTools,
              input.mcpConfig !== undefined,
              folder.manifest.helpers,
              input.mcpServers,
            ),
          };
    // crew.yaml `model` wins; cli.model only fills in when it names no Claude model.
    const model = cliModelFromRef(folder.manifest.model) ?? settings.model;

    const controller = new AbortController();
    const set = this.#running.get(conv.id) ?? new Set();
    set.add(controller);
    this.#running.set(conv.id, set);

    let needBreak = false;
    let streamed = false;
    const onEvent = (e: ClaudeCliEvent) => {
      const stream = input.stream();
      // Hand-offs show as their own bubbles; Shipmate's tools show under their plain names.
      if (e.type === "tool_start" || e.type === "tool_end") {
        const name = shipmateToolName(e.name);
        if (name === "delegate" || name === "ask_captain" || name === "ask_person") return;
        e = { ...e, name };
      }
      switch (e.type) {
        case "text": {
          let text = e.text;
          if (needBreak && stream.text && !stream.text.endsWith("\n\n")) {
            text = `${stream.text.endsWith("\n") ? "\n" : "\n\n"}${text}`;
          }
          needBreak = false;
          streamed = true;
          stream.text += text;
          emit({ type: "delta", conversationId: conv.id, streamId: stream.id, text });
          break;
        }
        case "tool_start":
          needBreak = true;
          emit({
            type: "tool",
            conversationId: conv.id,
            streamId: stream.id,
            phase: "start",
            toolCallId: e.id,
            toolName: e.name,
            summary: summarize(e.input),
          });
          break;
        case "tool_end":
          emit({
            type: "tool",
            conversationId: conv.id,
            streamId: stream.id,
            phase: "end",
            toolCallId: e.id,
            toolName: e.name,
            summary: summarize(typeof e.output === "string" ? e.output : { content: e.output }),
            isError: e.isError,
          });
          break;
        case "init":
          break;
      }
    };

    try {
      const startedAt = performance.now();
      const result = await runClaudeCli({
        cwd,
        prompt: input.prompt,
        appendSystemPrompt: this.#systemPrompt(input),
        ...(resume ? { resume } : {}),
        ...(input.mcpConfig ? { mcpConfig: input.mcpConfig } : {}),
        ...(input.webVpn ? { disableNativeWeb: true } : {}),
        ...(workspace
          ? { settingsJson: withWorkspaceGuard(input.settingsJson, workspace.dir) }
          : full
            ? { settingsJson: withGuard(input.settingsJson, fullAccessGuard(cwd, full)) }
            : input.settingsJson
              ? { settingsJson: input.settingsJson }
              : {}),
        ...(workspace || full ? { lockdown: { disallowedTools: CLI_SHELL_TOOLS } } : {}),
        settings: { ...settings, ...(model ? { model } : {}) },
        signal: controller.signal,
        onEvent,
      });

      if (!input.oneOff && result.sessionId && result.sessionId !== resume) {
        conv.sessionFiles = { ...conv.sessionFiles, [key]: result.sessionId };
        await this.db
          .update(conversations)
          .set({ sessionFiles: conv.sessionFiles })
          .where(eq(conversations.id, conv.id));
      }
      if (result.costUsd > 0 || result.usage.input > 0 || result.usage.output > 0) {
        input.record(
          input.usage,
          cliModel(result.model ?? model ?? "default"),
          cliUsage(result.usage, result.costUsd),
          // One CLI run can make several model calls; its wall time is the closest measure.
          performance.now() - startedAt,
          // On a subscription the CLI's cost is what the run would have cost at API prices.
          claudeCliBilling(result),
        );
      }
      input.onMeter?.({
        context: result.context,
        rateLimit: result.rateLimit,
        subscription: claudeCliBilling(result) === "subscription",
        model: `claude-code/${result.model ?? model ?? "default"}`,
      });
      // At the plan's limit: Claude Code says so as its reply (and its rate limit event says
      // "rejected"). The words are not a reply, so they leave the bubble, and the turn fails as
      // a usage limit so a backup model can answer.
      const said = result.isError ? (result.error ?? result.text) : result.text;
      if (
        !result.aborted &&
        (isClaudeLimitReply(said ?? "") ||
          (result.isError && result.rateLimit?.status === "rejected"))
      ) {
        const stream = input.stream();
        if (isClaudeLimitReply(stream.text) || !stream.text.trim()) stream.text = "";
        throw new UsageLimitError(
          (said ?? "").trim() || "Claude Code is at your plan's usage limit.",
          result.rateLimit?.resetsAt ?? null,
        );
      }
      if (!result.aborted && result.isError) {
        throw new Error(result.error ?? "the Claude Code CLI returned an error");
      }
      // Partial-message streaming is off on some CLI versions; fall back to the final text.
      const stream = input.stream();
      if (!streamed && !stream.text.trim() && result.text) {
        stream.text = result.text;
        emit({ type: "delta", conversationId: conv.id, streamId: stream.id, text: result.text });
      }
      return result.text || stream.text.trim();
    } finally {
      set.delete(controller);
      if (!set.size) this.#running.delete(conv.id);
    }
  }

  #systemPrompt({
    user,
    folder,
    mcpConfig,
    context,
    workspace,
    memoryIndex,
  }: CliTurnInput): string {
    return [
      folder.persona.trim(),
      "",
      "# Shipmate",
      "",
      `You are ${folder.manifest.name}, a crew member of a self-hosted Shipmate instance shared by several people.`,
      `You are talking with ${user.displayName} (${user.role}). Today is ${new Date().toISOString().slice(0, 10)}.`,
      mcpConfig
        ? `Shipmate's own tools (memory, lists and, for the Captain, the crew tools) are the \`mcp__${CLI_MCP_SERVER}__*\` tools. Use \`remember\` for durable facts worth keeping and \`recall\` to read a memory in full.`
        : "Shipmate's memory, skill and crew tools are not available in this session; the memory index below is for reference only.",
      "",
      memoryIndex,
      ...(context?.length ? ["", ...context] : []),
      ...(workspace
        ? [
            "",
            workspace.prompt,
            `Your Read, Edit and Write tools work in the project workspace (${workspace.dir}). Your own Bash tool is turned off here: run every shell command (git, tests, builds) with \`mcp__${CLI_MCP_SERVER}__bash\`, which runs it in the project's sandbox.`,
          ]
        : []),
    ].join("\n");
  }
}

/**
 * Tools every CLI crew member may use without asking, on top of its own `cli.allowedTools`:
 * reading (and Glob/Grep, which follow Read rules) inside its working folder, and looking things
 * up on the web. In `dontAsk` mode anything else is refused, so without these a fresh crew member
 * cannot even read its own files. The rest of the crew folder stays out of reach: memory/ holds
 * each person's private memories, which it reaches only through the user-scoped memory tools.
 */
export function defaultCliTools(crewDir: string): string[] {
  // `//` starts an absolute path in Claude Code permission rules.
  const abs = `${crewDir}/${CLI_WORKDIR}`.replace(/\\/g, "/").replace(/^\/*/, "");
  return [`Read(//${abs}/**)`, "WebSearch", "WebFetch"];
}

/**
 * Claude Code's sub agent tool, for crew with `helpers: true`. It was called Task and is now
 * Agent; both are allowed so either version of the CLI works. Sub agents get the same rules.
 */
export const CLI_HELPER_TOOLS = ["Task", "Agent"];

/**
 * The `--allowedTools` for a turn: the defaults, the crew member's own, its sub agent tool when
 * helpers are on, Shipmate's tools, and the tools of the MCP servers it was given.
 */
export function cliAllowedTools(
  crewDir: string,
  own: string[],
  shipmateTools: boolean,
  helpers = false,
  mcpServers: string[] = [],
): string[] {
  return [
    ...new Set([
      ...defaultCliTools(crewDir),
      ...own,
      ...(helpers ? CLI_HELPER_TOOLS : []),
      // Shipmate's tools go through its own approval policy, so the CLI may call them all.
      ...(shipmateTools ? [`mcp__${CLI_MCP_SERVER}`] : []),
      // So do an assigned server's tools (a PreToolUse hook asks Shipmate first, see cli-mcp.ts);
      // without this, dontAsk mode refuses a server someone gave the crew member.
      ...(shipmateTools ? mcpServers.map((id) => `mcp__${id}`) : []),
    ]),
  ];
}

/** Claude Code's shell tools (old and new names), turned off in a Shipyard workspace. */
export const CLI_SHELL_TOOLS = ["Bash", "BashOutput", "KillBash", "KillShell"];

/**
 * The `--allowedTools` for a turn in a Shipyard workspace: reading and changing files inside the
 * workspace, the web, helpers, and Shipmate's tools (its sandboxed `bash`, git_push and the
 * GitHub tools, behind the approval gate). Of the crew member's own rules only MCP and web ones
 * are kept: a broad `Read` or a shell rule would reach the Shipmate host. workspaceGuard enforces
 * the same whatever other settings allow.
 */
export function workspaceCliTools(
  dir: string,
  own: string[],
  helpers = false,
  mcpServers: string[] = [],
): string[] {
  const abs = dir.replace(/\\/g, "/").replace(/^\/*/, "");
  return [
    ...new Set([
      `Read(//${abs}/**)`,
      // Edit rules cover every tool that changes files (Edit, Write, NotebookEdit).
      `Edit(//${abs}/**)`,
      "WebSearch",
      "WebFetch",
      ...own.filter((rule) => /^(mcp__|WebFetch\b|WebSearch\b)/.test(rule)),
      ...(helpers ? CLI_HELPER_TOOLS : []),
      `mcp__${CLI_MCP_SERVER}`,
      ...mcpServers.map((id) => `mcp__${id}`),
    ]),
  ];
}

/** Claude Code tools a Shipyard run may use without a path check. */
const WORKSPACE_SAFE_TOOLS = [
  "WebSearch",
  "WebFetch",
  "TodoWrite",
  "ToolSearch",
  ...CLI_HELPER_TOOLS,
];
/** Claude Code's file tools, allowed in a Shipyard run only on paths inside the workspace. */
const WORKSPACE_FILE_TOOLS = [
  "Read",
  "Edit",
  "MultiEdit",
  "Write",
  "NotebookEdit",
  "NotebookRead",
  "Glob",
  "Grep",
  "LS",
];

/** Claude Code's tools that change files: allowed only on paths a guard root lets it write. */
const WRITE_FILE_TOOLS = ["Edit", "MultiEdit", "Write", "NotebookEdit"];

/**
 * The hook script fileGuard runs before each tool call (`node -e`, its config as JSON in the
 * first argument). Exit 2 blocks the call with its stderr as the reason, whatever any settings
 * allow.
 */
const GUARD_SCRIPT = `
const fs = require("node:fs"), path = require("node:path");
const SAFE = new Set(${JSON.stringify(WORKSPACE_SAFE_TOOLS)});
const FILES = new Set(${JSON.stringify(WORKSPACE_FILE_TOOLS)});
const WRITES = new Set(${JSON.stringify(WRITE_FILE_TOOLS)});
const real = (p) => {
  let head = p, rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync(head), ...rest.reverse()); } catch {}
    const up = path.dirname(head);
    if (up === head) return p;
    rest.push(path.basename(head));
    head = up;
  }
};
const config = JSON.parse(process.argv[1]);
const roots = config.roots.map((r) => ({ path: real(path.resolve(r.path)), write: r.write }));
const base = roots[0].path;
const under = (root, p) => { const r = path.relative(root, p); return r === "" || (!r.startsWith("..") && !path.isAbsolute(r)); };
const deny = (m) => { process.stderr.write(m); process.exit(2); };
let raw = "";
process.stdin.on("data", (c) => (raw += c)).on("end", () => {
  let e = {};
  try { e = JSON.parse(raw); } catch {}
  const name = String(e.tool_name || ""), input = e.tool_input || {};
  if (name.startsWith("mcp__") || SAFE.has(name)) process.exit(0);
  if (!FILES.has(name)) deny(name + " " + config.blockedTool);
  const write = WRITES.has(name);
  const paths = [input.file_path, input.notebook_path, input.path].filter((p) => typeof p === "string" && p);
  if (typeof input.pattern === "string" && name === "Glob" && path.isAbsolute(input.pattern)) {
    paths.push(input.pattern.replace(/[*?[{].*$/s, "") || "/");
  }
  for (const p of paths) {
    const abs = real(path.resolve(base, p));
    if (!roots.some((r) => (r.write || !write) && under(r.path, abs))) deny(write ? config.noWrite : config.noRead);
  }
  process.exit(0);
});
`;

export interface FileGuardConfig {
  /** Folders (or single files) its file tools may use; the first is where relative paths start. */
  roots: Array<{ path: string; write: boolean }>;
  /** Said after a blocked tool's name, e.g. "is not available in a Shipyard project." */
  blockedTool: string;
  noRead: string;
  noWrite: string;
}

/**
 * A PreToolUse hook (for `--settings`) that keeps Claude Code's file tools to `roots` (symlinks
 * resolved) and allows Shipmate's MCP tools, the web and helpers; anything else (a shell tool, an
 * unknown tool) is blocked. Allow rules from any settings file cannot widen this: a hook's block
 * wins over them.
 */
export function fileGuard(config: FileGuardConfig, node = process.execPath) {
  const code = Buffer.from(GUARD_SCRIPT).toString("base64");
  const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
  return {
    matcher: "*",
    hooks: [
      {
        type: "command" as const,
        command: `${q(node)} -e ${q(`eval(Buffer.from("${code}","base64").toString())`)} ${q(JSON.stringify(config))}`,
        timeout: 30,
      },
    ],
  };
}

/** The guard that keeps a Shipyard run inside its workspace. */
export function workspaceGuard(dir: string, node = process.execPath) {
  const where = `Only files inside the project workspace (${dir}) are available.`;
  return fileGuard(
    {
      roots: [{ path: dir, write: true }],
      blockedTool: `is not available in a Shipyard project. Run commands with mcp__${CLI_MCP_SERVER}__bash.`,
      noRead: where,
      noWrite: where,
    },
    node,
  );
}

/** `--settings` JSON with a guard hook added in front of any existing hooks. */
function withGuard(settingsJson: string | undefined, guard: ReturnType<typeof fileGuard>): string {
  const settings = (settingsJson ? JSON.parse(settingsJson) : {}) as {
    hooks?: { PreToolUse?: unknown[] };
  };
  const hooks = settings.hooks ?? {};
  return JSON.stringify({
    ...settings,
    hooks: { ...hooks, PreToolUse: [guard, ...(hooks.PreToolUse ?? [])] },
  });
}

/** `--settings` JSON with the workspace guard added in front of any existing hooks. */
export function withWorkspaceGuard(settingsJson: string | undefined, dir: string): string {
  return withGuard(settingsJson, workspaceGuard(dir));
}

/**
 * The full-access coordinator's file reach outside a project: its own working folder, then the
 * paths the Bridge worked out (see fullAccessFiles). Shell tools stay off; commands go through
 * Shipmate's `bash` tool, which runs them as a limited user.
 */
export function fullAccessGuard(cwd: string, files: FullAccessFiles, node = process.execPath) {
  return fileGuard(
    {
      roots: [
        { path: cwd, write: true },
        ...files.readWrite.map((path) => ({ path, write: true })),
        ...files.readOnly.map((path) => ({ path, write: false })),
      ],
      blockedTool: `is turned off. Run commands with mcp__${CLI_MCP_SERVER}__bash.`,
      noRead: "That file is not one you can reach.",
      noWrite:
        "That file cannot be changed here. Change crew settings with mcp__shipmate__edit_crew_member.",
    },
    node,
  );
}

/** Paths the full-access coordinator's file tools may use besides its own folder. */
export interface FullAccessFiles {
  readWrite: string[];
  readOnly: string[];
}

/**
 * The `--allowedTools` for a full-access coordinator: its working folder and `files`, the web,
 * helpers, Shipmate's tools (including its `bash`) and every MCP server it was given.
 */
export function fullAccessCliTools(
  cwd: string,
  files: FullAccessFiles,
  mcpServers: string[] = [],
): string[] {
  const abs = (p: string) => p.replace(/\\/g, "/").replace(/^\/*/, "");
  const rule = (tool: string, p: string) =>
    // A single file (CREW.md, crew.yaml) or a whole folder.
    /\.[a-z]+$/i.test(p) ? `${tool}(//${abs(p)})` : `${tool}(//${abs(p)}/**)`;
  return [
    ...new Set([
      rule("Read", cwd),
      rule("Edit", cwd),
      ...files.readWrite.flatMap((p) => [rule("Read", p), rule("Edit", p)]),
      ...files.readOnly.map((p) => rule("Read", p)),
      "WebSearch",
      "WebFetch",
      ...CLI_HELPER_TOOLS,
      `mcp__${CLI_MCP_SERVER}`,
      ...mcpServers.map((id) => `mcp__${id}`),
    ]),
  ];
}

/** `mcp__shipmate__delegate` → `delegate`; other tool names unchanged. */
export function shipmateToolName(name: string): string {
  const prefix = `mcp__${CLI_MCP_SERVER}__`;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/**
 * A crew member set to the crew default runs where the default does. With the Claude
 * subscription as the default (`claude-code/<alias>`), it runs on the Claude Code CLI with that
 * model, with a Codex model (`codex/<id>`) on the Codex CLI, with a Cursor model
 * (`cursor/<slug>`) on the Cursor CLI and with a Gemini CLI model (`gemini-cli/<id>`) on the
 * Gemini CLI; a CLI crew member on the default takes a Claude default's model. Anything else is
 * as is.
 */
export function onCrewDefault(folder: CrewFolder, defaultModel: string): CrewFolder {
  const m = folder.manifest;
  if (m.model !== DEFAULT_MODEL) return folder;
  const provider = splitModelRef(defaultModel)?.provider;
  if (provider === "claude-code") {
    return { ...folder, manifest: { ...m, backend: "claude-code-cli", model: defaultModel } };
  }
  if (provider === CODEX_PROVIDER) {
    return { ...folder, manifest: { ...m, backend: "codex-cli", model: defaultModel } };
  }
  if (provider === CURSOR_PROVIDER) {
    return { ...folder, manifest: { ...m, backend: "cursor-cli", model: defaultModel } };
  }
  if (provider === GEMINI_PROVIDER) {
    return { ...folder, manifest: { ...m, backend: "gemini-cli", model: defaultModel } };
  }
  if (m.backend === "claude-code-cli" && provider === "anthropic") {
    return { ...folder, manifest: { ...m, model: defaultModel } };
  }
  return folder;
}

/** `claude-code/sonnet` or `anthropic/claude-…` in crew.yaml → the CLI's --model; else its default. */
export function cliModelFromRef(ref: string): string | undefined {
  const r = splitModelRef(ref);
  if (!r) return undefined;
  return r.provider === "claude-code" || r.provider === "anthropic" ? r.id : undefined;
}

/** Usage rows are keyed by model; CLI turns appear as `claude-code/<model>` on the cost page. */
function cliModel(id: string): Model<Api> {
  return {
    id,
    name: id,
    api: "anthropic-messages",
    provider: "claude-code",
    baseUrl: "",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 0,
    maxTokens: 0,
  } as unknown as Model<Api>;
}

function cliUsage(
  u: { input: number; output: number; cacheRead: number; cacheWrite: number },
  costUsd: number,
): Usage {
  return {
    input: u.input,
    output: u.output,
    cacheRead: u.cacheRead,
    cacheWrite: u.cacheWrite,
    totalTokens: u.input + u.output + u.cacheRead + u.cacheWrite,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: costUsd },
  };
}

import { join } from "node:path";
import type { Api, AssistantMessage, ImageContent, Model } from "@earendil-works/pi-ai";
import { clampThinkingLevel } from "@earendil-works/pi-ai/compat";
import {
  AgentSession,
  type AgentSessionEvent,
  type BashOperations,
  type BashToolOptions,
  convertToLlm,
  createBashToolDefinition,
  createMcpExtension,
  DefaultResourceLoader,
  defineTool,
  type ExtensionRunner,
  type InlineExtension,
  type McpServerConfig,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { CREW_FILES } from "@shipmate/core";
import { Type } from "typebox";
import { type ApprovalHost, approvalExtension } from "./approval.js";
import { withBrowserRecovery } from "./browser-recovery.js";
import { childEnv } from "./claude-cli.js";
import type { CrewFolder } from "./folder.js";
import { guardExtension } from "./guard.js";
import { describeLocalTools, fitLocalTools } from "./local-budget.js";
import { mcpPool } from "./mcp-pool.js";
import { OpenCodeAgent } from "./opencode.js";
import { withSearchGuidance } from "./shell-recovery.js";

export interface CreateCrewSessionOptions {
  crew: CrewFolder;
  /**
   * Shared provider config directory (auth.json, models.json) for the whole instance.
   * Shipmate keeps it under /data/pi so every crew member uses the owner's providers (Q4).
   */
  agentDir: string;
  /** Reuse one runtime across sessions; created from agentDir when omitted. */
  modelRuntime?: ModelRuntime;
  /** Use this model instead of resolving crew.yaml's (e.g. a fallback when that has no key). */
  model?: Model<Api>;
  /** Install the optional per-turn context and answer hooks on this session. */
  assistedTurns?: boolean;
  /** Consult the active provider after fallback or model switches, including in Off mode. */
  isSelfHosted?: (provider: string) => boolean;
  /** Continue the most recent session in this crew member's folder instead of starting fresh. */
  continueRecent?: boolean;
  /** Reopen this saved session file (a conversation resuming). Takes precedence over continueRecent. */
  sessionFile?: string;
  /** Keep the session out of disk storage (tests, one-off routines). */
  inMemory?: boolean;
  /** Extra text appended to the system prompt, e.g. who is speaking and their memory. */
  appendSystemPrompt?: string[];
  /** Shipmate tools (memory, crew management, delegation); always enabled. */
  customTools?: ToolDefinition[];
  /** MCP servers this crew member may use, already resolved from the catalog and the vault. */
  mcpServers?: Record<string, McpServerConfig>;
  /** Keep file tools inside the crew folder (default on); see guard.ts. */
  guard?: boolean;
  /** Approval gates and audit (§13); without a host every tool call runs unasked. */
  approvals?: () => ApprovalHost;
  /** Instance- and user-wide skill folders to load besides the crew's own (readable, not writable). */
  skillPaths?: string[];
  /**
   * Work in a project workspace instead of the crew folder: file tools are confined to `dir`,
   * and the shell runs through `bash` (a sandbox container), never on the Shipmate host.
   */
  workspace?: { dir: string; bash: BashOperations };
  /**
   * Full access (the coordinator): extra paths its file tools may read and change, or only read,
   * on top of its own folder.
   */
  files?: { readWrite: string[]; readOnly: string[] };
  /**
   * Where shell commands run outside a workspace, instead of as Shipmate on the host (the
   * full-access coordinator's commands run as a limited user).
   */
  shell?: BashOperations;
}

export interface TurnAssistance {
  tools?: {
    visible(name: string): boolean;
    expand(): void;
    before(
      id: string,
      name: string,
      input: Record<string, unknown>,
    ): { block: true; reason: string; terminate?: boolean } | undefined;
  };
  historyLimit?: number;
  /** Optional topic for a bare abbreviation, on the provider copy only. */
  topic?: string;

  /** Advisory checklist, only in this turn's provider requests. */
  guide: string | (() => string);
  /** Optional replacement for the completed answer, including any caveat. */
  review: (answer: AssistantMessage) => Promise<string | undefined>;
}

export interface CrewSession {
  session: AgentSession;
  crew: CrewFolder;
  model: Model<Api>;
  /** Stream events (text deltas, tool calls, settled) to a UI or bridge. */
  subscribe: (listener: (event: AgentSessionEvent) => void) => () => void;
  /** `images` go with the text as image content (the model must accept images). */
  prompt: (text: string, images?: ImageContent[], assistance?: TurnAssistance) => Promise<void>;
  abort: () => Promise<void>;
  sessionFile: string | undefined;
  dispose: () => void;
}

/**
 * How Shipmate retries a model call that failed for a temporary reason (an outage like a Cloudflare
 * 520, a rate limit, a dropped connection): waits of 2, 4, 8, 16, 30 and 30 seconds, so about
 * 90 seconds in all. That rides out a provider's usual "retry after 60 seconds" without leaving
 * a chat hanging. The previous default (3 tries, 14 seconds) gave up during short OpenAI outages.
 */
export const MODEL_RETRY = {
  enabled: true,
  maxRetries: 6,
  baseDelayMs: 2_000,
  maxAgentDelayMs: 30_000,
} as const;

/**
 * When Shipmate summarises the older part of a long chat. Its defaults (compact 16K before the end,
 * keep the last 20K) suit large windows; on a small local one they leave a summarised chat still
 * too full to reply, so both scale down to a quarter of the window there.
 */
export function compactionFor(contextWindow: number) {
  const quarter = Math.floor(contextWindow / 4);
  return quarter > 0
    ? { reserveTokens: Math.min(16_384, quarter), keepRecentTokens: Math.min(20_000, quarter) }
    : {};
}

/** Split `provider/model-id` (the model id itself may contain slashes, e.g. OpenRouter). */
export function splitModelRef(ref: string): { provider: string; id: string } | undefined {
  const i = ref.indexOf("/");
  if (i <= 0 || i === ref.length - 1) return undefined;
  return { provider: ref.slice(0, i), id: ref.slice(i + 1) };
}

/**
 * Each crew member has an OpenCode tool loop and a Shipmate session.
 * The resource loader discovers skills and prompt templates in that folder; CREW.md is injected as the
 * project context file, so the on-disk layout is the configuration.
 */
export async function createCrewSession(options: CreateCrewSessionOptions): Promise<CrewSession> {
  const { crew, agentDir } = options;
  const modelRuntime =
    options.modelRuntime ??
    (await ModelRuntime.create({
      authPath: join(agentDir, "auth.json"),
      modelsPath: join(agentDir, "models.json"),
    }));

  let model = options.model;
  if (!model) {
    const ref = splitModelRef(crew.manifest.model);
    model = ref ? modelRuntime.getModel(ref.provider, ref.id) : undefined;
  }
  if (!model) throw new Error(`crew ${crew.slug}: model ${crew.manifest.model} is not configured`);

  const extensionFactories: InlineExtension[] = [
    {
      name: "shipmate-opencode",
      factory(extensions) {
        extensions.on("before_agent_start", ({ systemPromptOptions: prompt }) => {
          if (prompt.customPrompt) return;
          prompt.customPrompt = [
            "You are an agent in ShipMate running on OpenCode. Follow your assigned role.",
            "Use the tools supplied with this request. Respect the user's approvals and workspace boundaries.",
            "For code edits, inspect the relevant files, make targeted changes, and verify the result.",
            "Report what you tested and anything you could not verify.",
          ].join(" ");
          const visible = prompt.selectedTools.filter((name) => !prompt.hiddenTools.includes(name));
          prompt.sections.tools = visible
            .map((name) =>
              prompt.toolSnippets[name] ? `${name}: ${prompt.toolSnippets[name]}` : name,
            )
            .join("\n");
          prompt.sections.rules = [
            ...new Set([
              ...visible.flatMap((name) => prompt.toolGuidelines[name] ?? []),
              ...prompt.promptGuidelines,
            ]),
          ].join("\n");
        });
      },
    },
  ];
  let assistance: TurnAssistance | undefined;
  if (options.assistedTurns) {
    extensionFactories.push({
      name: "shipmate-turn-assistance",
      factory(extensions) {
        extensions.on("tool_call", (event) => {
          const input = event.input as Record<string, unknown>;
          const block = assistance?.tools?.before(event.toolCallId, event.toolName, input);
          if (block)
            options.approvals?.().audit({ toolName: event.toolName, input, decision: "blocked" });
          return block;
        });
        extensions.on("context_with_system", ({ messages: original }) => {
          // Project declarations without modifying the session's active tools or
          // persisted history. Reopening a conversation restores the same permissions.
          const visible = (name: string) =>
            assistance?.tools?.visible(name) ?? name !== "expand_tools";
          const current = original.findLastIndex((m) => m.role === "user");
          const limit = assistance?.historyLimit;
          const messages = original.map((m, index) => {
            if (m.role === "system")
              return {
                ...m,
                ...(m.toolsAdded
                  ? { toolsAdded: m.toolsAdded.filter((t) => visible(t.name)) }
                  : {}),
                ...(m.toolsRemoved
                  ? { toolsRemoved: m.toolsRemoved.filter((t) => visible(t.name)) }
                  : {}),
              };
            if (limit && index < current && m.role === "toolResult") {
              return {
                ...m,
                content: m.content.map((c) =>
                  c.type === "text" && c.text.length > limit
                    ? {
                        ...c,
                        text:
                          c.text.slice(0, limit / 2) +
                          "\n[older output shortened]\n" +
                          c.text.slice(-limit / 2),
                      }
                    : c,
                ),
              };
            }
            return m;
          });
          if (!assistance?.guide) return { messages };
          // Copy the provider request. Keep the stored user text intact and never give a
          // model-generated checklist system privileges.
          const i = messages.findLastIndex((m) => m.role === "user");
          const user = messages[i];
          if (user?.role !== "user") return;
          const guide =
            typeof assistance.guide === "function" ? assistance.guide() : assistance.guide;
          const prefix = assistance.topic ? `In ${assistance.topic}, ` : "";
          if (!guide && !prefix) return { messages };
          const note = guide ? `\n\n${guide}` : "";
          const content =
            typeof user.content === "string"
              ? prefix + user.content + note
              : [
                  ...(prefix ? [{ type: "text" as const, text: prefix }] : []),
                  ...user.content,
                  ...(note ? [{ type: "text" as const, text: note }] : []),
                ];
          return { messages: messages.with(i, { ...user, content }) };
        });
        extensions.on("message_end", async ({ message }) => {
          if (
            !assistance ||
            message.role !== "assistant" ||
            message.stopReason !== "stop" ||
            message.content.some((c) => c.type === "toolCall")
          )
            return;
          // Finalize the same message before the transcript stores it. Do not queue another user
          // turn, retain the discarded draft or allow a second tool execution.
          const text = await assistance.review(message);
          if (!text) return;
          return { message: { ...message, content: [{ type: "text", text }] } };
        });
      },
    });
  }
  if (options.isSelfHosted) {
    extensionFactories.push({
      name: "shipmate-local-budget",
      factory(extensions) {
        extensions.on("context_with_system", ({ messages }, ctx) => {
          if (ctx.model && options.isSelfHosted?.(ctx.model.provider)) {
            const fitted = fitLocalTools(messages, ctx.model);
            return { messages: assistance?.tools ? describeLocalTools(fitted) : fitted };
          }
        });
      },
    });
  }
  const skillPaths = options.skillPaths ?? [];
  const workspace = options.workspace;
  const cwd = workspace?.dir ?? crew.dir;
  if (options.guard !== false) {
    extensionFactories.push({
      name: "shipmate-guard",
      factory: guardExtension({
        root: cwd,
        // In a workspace the crew member can still read its own folder (skills, prompts).
        readable: [
          ...(workspace ? [crew.dir, ...skillPaths] : skillPaths),
          ...(options.files?.readOnly ?? []),
        ],
        ...(options.files?.readWrite.length ? { writable: options.files.readWrite } : {}),
      }),
    });
  }
  if (options.approvals) {
    extensionFactories.push({
      name: "shipmate-approvals",
      factory: approvalExtension({ manifest: crew.manifest, host: options.approvals }),
    });
  }
  const mcpServers = Object.entries(options.mcpServers ?? {});
  if (mcpServers.length) {
    extensionFactories.push({
      name: "shipmate-mcp",
      factory: withBrowserRecovery(
        createMcpExtension({
          loadConfig: () => ({
            servers: mcpServers.map(([name, config]) => ({ name, config, source: "shipmate" })),
            autoEnableCodemode: false,
            errors: [],
          }),
          createTransport: mcpPool.transports(agentDir),
          logPath: join(agentDir, "mcp.log"),
          startupWaitMs: 5000,
        }),
        options.mcpServers?.browser,
      ),
    });
  }

  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    additionalSkillPaths: [join(crew.dir, CREW_FILES.skillsDir), ...skillPaths],
    additionalPromptTemplatePaths: [join(crew.dir, CREW_FILES.promptsDir)],
    extensionFactories,
    // Built-in MCP reads ~/.pi mcp.json; Shipmate supplies its own servers per crew member.
    disabledBuiltinExtensions: ["mcp"],
    agentsFilesOverride: () => ({
      agentsFiles: crew.persona
        ? [{ path: join(crew.dir, CREW_FILES.persona), content: crew.persona }]
        : [],
    }),
    ...(options.appendSystemPrompt ? { appendSystemPrompt: options.appendSystemPrompt } : {}),
  });
  await resourceLoader.reload();

  const sessionDir = join(crew.dir, CREW_FILES.sessionsDir);
  const sessionManager = options.inMemory
    ? SessionManager.inMemory(cwd)
    : options.sessionFile
      ? SessionManager.open(options.sessionFile, sessionDir, cwd)
      : options.continueRecent
        ? SessionManager.continueRecent(cwd, sessionDir)
        : SessionManager.create(cwd, sessionDir);

  const shell = !crew.manifest.tools.length || crew.manifest.tools.includes("bash");
  const bashOptions: BashToolOptions = workspace
    ? { operations: workspace.bash }
    : options.shell
      ? { operations: options.shell }
      : { spawnHook: (ctx) => ({ ...ctx, env: childEnv(ctx.env) }) };
  const customTools = [
    ...(options.customTools ?? []),
    ...(options.assistedTurns
      ? [
          defineTool({
            name: "expand_tools",
            label: "More tools",
            description:
              "Show the remaining permitted tool definitions for this turn if this task needs another tool.",
            parameters: Type.Object({}),
            async execute() {
              assistance?.tools?.expand();
              return {
                content: [
                  { type: "text" as const, text: "Available tools expanded for this turn." },
                ],
                details: undefined,
              };
            },
          }),
        ]
      : []),
    // Replaces the built-in bash, so commands go to the sandbox, or on the Shipmate host run
    // without Shipmate's secrets and its NODE_ENV (see childEnv).
    ...(workspace || shell
      ? [
          withSearchGuidance(
            createBashToolDefinition(cwd, bashOptions),
          ) as unknown as ToolDefinition,
        ]
      : []),
  ];
  // An explicit tool list is an allowlist, so Shipmate's own tools and MCP tools are added to it.
  const tools = crew.manifest.tools.length
    ? [
        ...crew.manifest.tools,
        ...customTools.map((t) => t.name),
        ...(mcpServers.length ? ["mcp__*"] : []),
      ]
    : undefined;

  const settingsManager = SettingsManager.inMemory({
    retry: MODEL_RETRY,
    compaction: compactionFor(model.contextWindow),
  });
  const previous = sessionManager.buildSessionContext();
  const hasLevel = sessionManager
    .getBranch()
    .some((entry) => entry.type === "thinking_level_change");
  const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
  const restored = hasLevel && levels.find((level) => level === previous.thinkingLevel);
  const thinkingLevel = clampThinkingLevel(model, restored || "medium");
  if (!previous.messages.length) sessionManager.appendModelChange(model.provider, model.id);
  if (!hasLevel) sessionManager.appendThinkingLevelChange(thinkingLevel);

  // Keep the existing on-disk transcript and approval extensions. The provider transport
  // resolves stored credentials per call, including after a model switch or token refresh.
  const extensionRunnerRef: { current?: ExtensionRunner } = {};
  const agent = new OpenCodeAgent({
    initialState: { model, thinkingLevel, messages: previous.messages },
    convertToLlm,
    sessionId: sessionManager.getSessionId(),
    transformContext: async (messages) =>
      extensionRunnerRef.current?.emitContext(messages) ?? messages,
    streamFn: (selected, context, request) =>
      modelRuntime.streamSimple(selected, context, {
        ...settingsManager.getProviderRetrySettings(),
        timeoutMs: settingsManager.getHttpIdleTimeoutMs() || 2_147_483_647,
        ...request,
      }),
  });
  const session = new AgentSession({
    agent,
    cwd,
    modelRuntime,
    customTools,
    resourceLoader,
    sessionManager,
    settingsManager,
    extensionRunnerRef,
    initialActiveToolNames: tools ?? ["read", "bash", "edit", "write"],
    usesDefaultTools: !tools,
    ...(tools ? { allowedToolNames: tools } : {}),
  });
  if (mcpServers.length) await session.bindExtensions({});

  return {
    session,
    crew,
    model,
    subscribe: (listener) => session.subscribe(listener),
    async prompt(text, images, turn) {
      assistance = turn;
      try {
        await session.prompt(text, images?.length ? { images } : undefined);
      } finally {
        assistance = undefined;
      }
    },
    abort: () => session.abort(),
    get sessionFile() {
      return sessionManager.getSessionFile();
    },
    dispose: () => session.dispose(),
  };
}

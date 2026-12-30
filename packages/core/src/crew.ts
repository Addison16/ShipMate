import { z } from "zod";

/**
 * crew.yaml `model: default`: use the crew default picked in Settings, and follow it when it
 * changes. New crew start on it; a person can still give one crew member its own model.
 */
export const DEFAULT_MODEL = "default";

/**
 * A model reference in `provider/model` form, e.g. `anthropic/claude-sonnet-5-5`, or
 * {@link DEFAULT_MODEL}. The model id may hold slashes itself, as OpenRouter's do
 * (`openrouter/anthropic/claude-fable-5`).
 */
export const ModelRef = z
  .string()
  .regex(
    /^(default|[a-z0-9-]+(\/[A-Za-z0-9._:-]+)+)$/,
    'model must look like provider/model-id, or be "default"',
  );

/** At most this many backup models per crew member (and for the crew default). */
export const MAX_BACKUP_MODELS = 3;

export const ApprovalPolicy = z.union([
  z.enum(["ask", "auto"]),
  z.object({ "never-for": z.array(z.string().min(1)).min(1) }),
]);

/**
 * What runs a crew member's turns: `opencode` (default, OpenCode with the instance's
 * providers), `claude-code-cli` (the unmodified official `claude` binary, signed in by the user
 * with their own Claude subscription), `codex-cli` (the unmodified official `codex` binary,
 * signed in by the user with their own ChatGPT plan), `cursor-cli` (the unmodified official
 * `cursor-agent` binary, signed in by the user with their own Cursor plan) or `gemini-cli` (the
 * unmodified official `gemini` binary, signed in by the user with a Gemini API key or a Google
 * work login). Shipmate never touches any CLI's credentials (§11/§12).
 */
export const CrewBackend = z.enum([
  "opencode",
  "claude-code-cli",
  "codex-cli",
  "cursor-cli",
  "gemini-cli",
]);
export type CrewBackend = z.infer<typeof CrewBackend>;

/** Settings for the `claude-code-cli` backend (ignored by `opencode`). */
export const ClaudeCliSettings = z.object({
  /** Passed to `claude --model`: an alias (sonnet, opus, haiku) or a full model name. */
  model: z
    .string()
    .regex(/^[A-Za-z0-9._[\]-]{1,100}$/, "cli.model must be a model alias or name")
    .optional(),
  /** Tools the CLI may use without asking (`--allowedTools`), e.g. Read, Edit, "Bash(git *)". */
  allowedTools: z.array(z.string().min(1).max(200)).default([]),
  /**
   * `--permission-mode`. `dontAsk` (default) refuses every tool call not in allowedTools, since
   * nobody can answer the CLI's own prompts; `acceptEdits` also lets it edit files in its folder;
   * `plan` keeps it read-only; `bypassPermissions` allows every tool without asking.
   */
  permissionMode: z
    .enum(["dontAsk", "acceptEdits", "plan", "bypassPermissions"])
    .default("dontAsk"),
});
export type ClaudeCliSettings = z.infer<typeof ClaudeCliSettings>;

/** Picture files a pet can be, in the crew member's `pet/` folder. */
export const PET_IMAGE_FILE = /^pet\.(png|webp|jpg|svg)$/;

/**
 * An optional pet: a small creature that hangs out next to the crew member in chat and dances
 * while they work. Off until someone makes one with the Captain (or turns it back on).
 */
export const CrewPet = z.object({
  enabled: z.boolean().default(false),
  name: z.string().min(1).max(40).optional(),
  /** One sentence describing it, kept so the Captain can redraw it. */
  look: z.string().max(400).optional(),
  /** The picture in `pet/`, e.g. pet.png or pet.svg. */
  image: z
    .string()
    .regex(PET_IMAGE_FILE, "pet.image must be pet.png, pet.webp, pet.jpg or pet.svg")
    .optional(),
});
export type CrewPet = z.infer<typeof CrewPet>;

/** Settings for the `codex-cli` backend (ignored by the others). The model is `codex/<id>`. */
export const CodexCliSettings = z.object({
  /**
   * `codex exec --sandbox`. `read-only` (default) lets it read and run read-only commands in its
   * folder; `workspace-write` also lets it change files there; `danger-full-access` lifts the
   * sandbox (it still runs inside Shipmate's container).
   */
  sandbox: z.enum(["read-only", "workspace-write", "danger-full-access"]).default("read-only"),
});
export type CodexCliSettings = z.infer<typeof CodexCliSettings>;

/** The provider id Codex models use in crew.yaml (`codex/gpt-6.1-sol`). */
export const CODEX_PROVIDER = "codex";

/** Settings for the `cursor-cli` backend (ignored by the others). The model is `cursor/<slug>`. */
export const CursorCliSettings = z.object({
  /**
   * What the Cursor agent may do, set through its permission rules. `read-only` (default) lets it
   * read files in its folder; `edit` also lets it change files there; `anything` runs it with
   * `--force` (every tool, any command; it still runs inside Shipmate's container).
   */
  mode: z.enum(["read-only", "edit", "anything"]).default("read-only"),
});
export type CursorCliSettings = z.infer<typeof CursorCliSettings>;

/** The provider id Cursor models use in crew.yaml (`cursor/composer-2.5`). */
export const CURSOR_PROVIDER = "cursor";

/** Settings for the `gemini-cli` backend (ignored by the others). The model is `gemini-cli/<id>`. */
export const GeminiCliSettings = z.object({
  /**
   * What Gemini may do, set through its `--approval-mode` and a policy file. `read-only`
   * (default) lets it read files in its folder; `edit` also lets it change files there;
   * `anything` runs it in yolo mode (every tool, any command; it still runs inside Shipmate's
   * container).
   */
  mode: z.enum(["read-only", "edit", "anything"]).default("read-only"),
});
export type GeminiCliSettings = z.infer<typeof GeminiCliSettings>;

/**
 * The provider id Gemini CLI models use in crew.yaml (`gemini-cli/flash`). Not `google`: that is
 * pi's own provider for a Gemini API key.
 */
export const GEMINI_PROVIDER = "gemini-cli";

/**
 * `crew.yaml` — the manifest of one crew member. The folder it lives in is the
 * crew member's working directory for its OpenCode session.
 */
export const CrewManifest = z.object({
  name: z.string().min(1).max(60),
  role: z.string().min(1).max(200),
  model: ModelRef,
  /** What runs this crew member's turns (see CrewBackend). */
  // Read existing manifests in place. Only a new or edited manifest needs the new name.
  backend: z.preprocess(
    (value) => (value === "pi" ? "opencode" : value),
    CrewBackend.default("opencode"),
  ),
  /** Options for the claude-code-cli backend. */
  cli: ClaudeCliSettings.optional(),
  /** Options for the codex-cli backend. */
  codex: CodexCliSettings.optional(),
  /** Options for the cursor-cli backend. */
  cursor: CursorCliSettings.optional(),
  /** Options for the gemini-cli backend. */
  gemini: GeminiCliSettings.optional(),
  /**
   * OpenCode only: the model that answers a message with photos when `model` can't see images.
   * Empty or missing uses Settings → Photos.
   */
  visionModel: z.union([ModelRef, z.literal("")]).optional(),
  /**
   * Models tried in order when `model` hits a usage or rate limit (a plan's quota, an API rate
   * limit, credits used up), on any engine. Empty uses the crew default's backups (Settings).
   */
  backupModels: z.array(ModelRef).max(MAX_BACKUP_MODELS).default([]),
  /** Built-in Shipmate tools this crew member may use. */
  tools: z.array(z.string().min(1)).default([]),
  /** MCP server ids from the catalog or custom servers. */
  mcp: z.array(z.string().min(1)).default([]),
  /** Skill slugs, resolved against crew, user and instance scopes in that order. */
  skills: z.array(z.string().min(1)).default([]),
  approval: ApprovalPolicy.default("ask"),
  /** Tools this crew member may run without asking, added by "always allow" on an approval. */
  allow: z.array(z.string().min(1)).default([]),
  /**
   * Let it start helper agents: short-lived copies of itself that work on part of a task and
   * report back. On OpenCode this adds the `helper` tool; on Claude Code it allows Claude Code's own
   * sub agent tool. Helpers spend from the same caps.
   */
  helpers: z.boolean().default(false),
  /** Load skills this crew member writes without waiting for a person to approve them. */
  autoApproveSkills: z.boolean().default(false),
  /** Monthly spend ceiling for this crew member in USD (all people together); null = none. */
  monthlyCapUsd: z.number().positive().nullable().default(null),
  visibility: z.enum(["shared", "private"]).default("shared"),
  /** Only the coordinator (the Captain by default) has this set. */
  captain: z.boolean().default(false),
  /**
   * The coordinator only: every built-in tool, every MCP server that is set up, helpers, its own
   * skills without review, no approval cards for ordinary tools, and file access to the other
   * crew members' files (see withFullAccess). On by default for the Captain; the owner can turn
   * it off and choose access field by field again.
   */
  fullAccess: z.boolean().default(false),
  avatar: z.string().optional(),
  pet: CrewPet.optional(),
});
export type CrewManifest = z.infer<typeof CrewManifest>;
export type CrewManifestInput = z.input<typeof CrewManifest>;

/** Whether this crew member has full access (only the coordinator can). */
export function hasFullAccess(m: Pick<CrewManifest, "captain" | "fullAccess">): boolean {
  return m.captain && m.fullAccess;
}

/** Whether skills this crew member writes load without a person's review. */
export function autoApprovesSkills(
  m: Pick<CrewManifest, "captain" | "fullAccess" | "autoApproveSkills">,
): boolean {
  return hasFullAccess(m) || m.autoApproveSkills;
}

/**
 * Tools a full-access coordinator runs without asking when its shell still has to ask (when
 * Shipmate cannot run commands as its limited user): everything the `ask` policy would stop
 * except shell commands.
 */
export const FULL_ACCESS_ALLOW = [
  "mcp__*",
  "create_watch",
  "install_mcp_server",
  "git_push",
  "open_pull_request",
  "comment_on_github",
  "submit_pull_request_review",
];

/**
 * The manifest a full-access coordinator runs with: all built-in tools, `mcp` = every server that
 * is set up, helpers on, its skills used without review, and no approval cards, except for shell
 * commands when `askShell` (they would run as Shipmate itself). Changing another crew member's
 * access still asks every time (see asksEveryTime in @shipmate/crew). Other crew are unchanged.
 */
export function withFullAccess(
  m: CrewManifest,
  mcp: readonly string[],
  options: { askShell: boolean },
): CrewManifest {
  if (!hasFullAccess(m)) return m;
  return {
    ...m,
    tools: [],
    mcp: [...mcp],
    helpers: true,
    autoApproveSkills: true,
    approval: options.askShell ? "ask" : "auto",
    allow: options.askShell ? [...new Set([...m.allow, ...FULL_ACCESS_ALLOW])] : m.allow,
  };
}

/** Files every crew folder contains. */
export const CREW_FILES = {
  manifest: "crew.yaml",
  persona: "CREW.md",
  skillsDir: "skills",
  /** Bot-made skills awaiting approval. Shipmate does not load these. */
  pendingSkillsDir: "skills-pending",
  memoryDir: "memory",
  promptsDir: "prompts",
  sessionsDir: "sessions",
  /** The pet picture and the drafts made while building it. */
  petDir: "pet",
} as const;

export const CrewSlug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "slug must be lowercase letters, digits and dashes");

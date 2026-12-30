import { relations, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const userRole = pgEnum("user_role", ["owner", "admin", "member"]);

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash"),
  oidcSubject: text("oidc_subject").unique(),
  role: userRole("role").notNull().default("member"),
  /** Monthly cost cap in USD cents; null = no cap. */
  monthlyCapCents: integer("monthly_cap_cents"),
  /** The cap also counts subscription use at its API-price estimate, not only real spend. */
  capCountsPlans: boolean("cap_counts_plans").notNull().default(true),
  /** Members only: crew slugs this person may use besides the Captain; null = every shared one. */
  allowedCrew: jsonb("allowed_crew").$type<string[]>(),
  /** Linked Discord account (phase 3). */
  discordUserId: text("discord_user_id").unique(),
  /** Linked Telegram account (phase 5). */
  telegramUserId: text("telegram_user_id").unique(),
  /** Linked Slack account in the connected workspace (phase 5). */
  slackUserId: text("slack_user_id").unique(),
  /** Web app appearance (theme mode, color theme); parsed with UserPreferences. */
  preferences: jsonb("preferences").notNull().default({}),
  /** Sign-in codes: the authenticator secret (encrypted with the vault); null = never set up. */
  totpSecret: text("totp_secret"),
  /** When sign-in codes were turned on; null = off (a secret alone is a setup not finished). */
  totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
  /** The 30-second step of the last code accepted, so a code cannot be used twice. */
  totpLastStep: integer("totp_last_step"),
  /** SHA-256 of each unused backup code. */
  totpBackupCodes: jsonb("totp_backup_codes").$type<string[]>(),
  createdAt: createdAt(),
});

export const crewMembers = pgTable("crew_members", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").notNull(),
  model: text("model").notNull(),
  captain: boolean("captain").notNull().default(false),
  visibility: text("visibility").notNull().default("shared"),
  /** Owner of a private crew member; null for shared crew. */
  ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
  createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
  /** Parsed crew.yaml, cached from disk. Disk is the source of truth. */
  manifest: jsonb("manifest").notNull(),
  /** active | pending_review (recruited by the Captain, awaiting a person's review). */
  status: text("status").notNull().default("active"),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const conversations = pgTable(
  "conversations",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title"),
    /** "bridge" = group chat with the Captain; "direct" = one crew member. */
    kind: text("kind").notNull().default("bridge"),
    /** Where it lives: web, discord, routine. */
    surface: text("surface").notNull().default("web"),
    externalId: text("external_id"),
    /** Brought over from another app ("chatgpt" | "claude"); null = started here. */
    importedFrom: text("imported_from"),
    /** The secret in this chat's read-only link; null = not shared. */
    shareToken: text("share_token").unique(),
    /** The link shows messages up to this moment, so later ones stay private until re-shared. */
    sharedThrough: timestamp("shared_through", { withTimezone: true }),
    /** The chat's name at that moment; the link shows this one, not a later name. */
    sharedTitle: text("shared_title"),
    /** A private chat: deleted when ended or left idle, kept out of search and agents' memory. */
    privateChat: boolean("private_chat").notNull().default(false),
    /** For "direct" conversations: the crew member being talked to. */
    crewMemberId: uuid("crew_member_id").references(() => crewMembers.id, { onDelete: "set null" }),
    /** Shipyard project whose workspace this conversation works in. */
    projectId: uuid("project_id").references((): AnyPgColumn => projects.id, {
      onDelete: "set null",
    }),
    /** pi session file per crew member slug, so a conversation resumes with full context. */
    sessionFiles: jsonb("session_files").$type<Record<string, string>>().notNull().default({}),
    /** Pinned to the top of the person's list; null = not pinned. */
    pinnedAt: timestamp("pinned_at", { withTimezone: true }),
    /** Put away, out of the main list; null = not archived. A new message brings it back. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /** Set while the crew are answering here; still set at startup = the server restarted mid-reply. */
    turnStartedAt: timestamp("turn_started_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("conversations_user_idx").on(t.userId, t.updatedAt)],
);

/**
 * The other people in a group chat. The chat still belongs to the person who started it
 * (conversations.userId); members can read it and write in it, nothing more.
 */
export const conversationMembers = pgTable(
  "conversation_members",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.userId] }),
    index("conversation_members_user_idx").on(t.userId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: id(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    /** Set when a human wrote it. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Set when a crew member wrote it. */
    crewMemberId: uuid("crew_member_id").references(() => crewMembers.id, { onDelete: "set null" }),
    role: text("role").notNull(), // user | assistant | system | tool
    content: text("content").notNull(),
    meta: jsonb("meta"),
    createdAt: createdAt(),
  },
  (t) => [
    index("messages_conversation_idx").on(t.conversationId, t.createdAt),
    // Conversation search; queries must use the same expression to hit it.
    index("messages_content_search_idx").using("gin", sql`to_tsvector('english', ${t.content})`),
  ],
);

export const providers = pgTable("providers", {
  id: id(),
  /** anthropic | openai | xai | google | openrouter | ollama | openai-compatible | claude-code-cli */
  kind: text("kind").notNull(),
  label: text("label").notNull(),
  baseUrl: text("base_url"),
  /** Vault reference, never the secret itself. */
  secretRef: text("secret_ref"),
  /** Model ids for self-hosted kinds (ollama, openai-compatible), probed or typed in. */
  models: jsonb("models").$type<string[]>().notNull().default([]),
  /** Self-hosted kinds: context size the owner set for every model; null means ask the server. */
  contextWindow: integer("context_window"),
  /** Self-hosted kinds: context size per model id, as the server last reported it. */
  modelContexts: jsonb("model_contexts").$type<Record<string, number>>().notNull().default({}),
  /** Explicit output limits per local model, separate from the loaded context size. */
  modelOutputLimits: jsonb("model_output_limits")
    .$type<Record<string, number>>()
    .notNull()
    .default({}),
  /** Self-hosted kinds: longest reply (tokens, thinking included) the owner set; null = no owner limit. */
  maxOutput: integer("max_output"),
  /** Per local model. Missing means off, 1 runs in sequence, 2–6 permit parallel app agents. */
  appAgentLimits: jsonb("app_agent_limits").$type<Record<string, number>>().notNull().default({}),
  /** Self-hosted kinds: whether the models can see photos, as the owner set it; null = the server's. */
  vision: boolean("vision"),
  /** Self-hosted kinds: per model id, whether the server said it can see images. */
  modelVision: jsonb("model_vision").$type<Record<string, boolean>>().notNull().default({}),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: createdAt(),
});

export const secrets = pgTable("secrets", {
  ref: text("ref").primaryKey(),
  /** AES-256-GCM: iv || ciphertext || tag, base64. */
  ciphertext: text("ciphertext").notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One row per model call, so cost is attributable per user, crew and routine (Q3, Q4). */
export const usageEvents = pgTable(
  "usage_events",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    crewMemberId: uuid("crew_member_id").references(() => crewMembers.id, { onDelete: "set null" }),
    routineId: uuid("routine_id"),
    conversationId: uuid("conversation_id"),
    model: text("model").notNull(),
    inputTokens: bigint("input_tokens", { mode: "number" }).notNull().default(0),
    outputTokens: bigint("output_tokens", { mode: "number" }).notNull().default(0),
    cacheReadTokens: bigint("cache_read_tokens", { mode: "number" }).notNull().default(0),
    cacheWriteTokens: bigint("cache_write_tokens", { mode: "number" }).notNull().default(0),
    /** Real API spend; 0 for calls covered by a subscription (see billing). */
    costMicroUsd: bigint("cost_micro_usd", { mode: "number" }).notNull().default(0),
    /** "api" (billed per token) or "subscription" (covered by a Claude or ChatGPT plan). */
    billing: text("billing").$type<"api" | "subscription">().notNull().default("api"),
    /** For subscription calls: an estimate of what the call would have cost at API prices. */
    apiEquivalentMicroUsd: bigint("api_equivalent_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    /** How long the model took to answer this call, in ms; null for calls recorded before it was kept. */
    durationMs: integer("duration_ms"),
    createdAt: createdAt(),
  },
  (t) => [index("usage_user_time_idx").on(t.userId, t.createdAt)],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    crewMemberId: uuid("crew_member_id").references(() => crewMembers.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    decision: text("decision"), // approved | denied | auto
    detail: jsonb("detail"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_time_idx").on(t.createdAt)],
);

/**
 * Personal keys for other apps (Siri Shortcuts, Home Assistant, scripts). A key lets its holder
 * message agents as its owner through /api/v1 and nothing else. Only the key's SHA-256 is stored.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** The first characters of the key, so the person can tell their keys apart. */
    hint: text("hint").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("api_keys_user_idx").on(t.userId)],
);

/** Browser sessions. The cookie holds a random token; only its SHA-256 is stored. */
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** The browser's User-Agent at sign-in, so the person can tell their devices apart. */
    userAgent: text("user_agent"),
    /** When the session was last used, to within a few minutes. */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("auth_sessions_user_idx").on(t.userId)],
);

/** Instance settings (captain name, default model, ...), one JSON value per key. */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  conversations: many(conversations),
}));
export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  user: one(users, { fields: [conversations.userId], references: [users.id] }),
  messages: many(messages),
}));

/**
 * Background tasks: work the Captain handed to a crew member, who does it in a chat of its own
 * while the person carries on in the chat it came from. The result goes back to that chat.
 */
export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Counts up within the chat it came from ("task 3"), so a model can name it. */
    number: integer("number").notNull(),
    /** The chat the Captain handed it over in; its result is reported there. */
    parentConversationId: uuid("parent_conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    /** The task's own chat, where the crew member works (surface "task"). */
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    crewSlug: text("crew_slug").notNull(),
    title: text("title").notNull(),
    /** What was asked, as the Captain wrote it. */
    prompt: text("prompt").notNull(),
    /** queued | running | waiting (for the person) | done | failed | stopped */
    status: text("status").notNull().default("queued"),
    /** The crew member's latest reply. */
    result: text("result"),
    error: text("error"),
    /** How many times it was sent back with notes after a result. */
    rounds: integer("rounds").notNull().default(0),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("tasks_parent_number_idx").on(t.parentConversationId, t.number),
    uniqueIndex("tasks_conversation_idx").on(t.conversationId),
    index("tasks_user_idx").on(t.userId, t.createdAt),
  ],
);

/** Watches (routines): a crew member runs a prompt on a schedule, webhook or after another. */
export const watches = pgTable("watches", {
  id: id(),
  name: text("name").notNull(),
  crewSlug: text("crew_slug").notNull(),
  /** WatchTrigger from @shipmate/core. */
  trigger: jsonb("trigger").notNull(),
  prompt: text("prompt").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  /** fresh | continue */
  session: text("session").notNull().default("fresh"),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Secret part of the webhook URL. */
  webhookToken: text("webhook_token").notNull(),
  /** pi session file reused when session = continue. */
  sessionFile: text("session_file"),
  /** Monthly spend ceiling in USD cents; null = none. */
  monthlyCapCents: integer("monthly_cap_cents"),
  createdAt: createdAt(),
});

export const watchRuns = pgTable(
  "watch_runs",
  {
    id: id(),
    watchId: uuid("watch_id")
      .notNull()
      .references(() => watches.id, { onDelete: "cascade" }),
    /** running | succeeded | failed | waiting_approval */
    status: text("status").notNull().default("running"),
    /** schedule | manual | webhook | after */
    cause: text("cause").notNull(),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    output: text("output"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("watch_runs_watch_idx").on(t.watchId, t.startedAt),
    // At most one active run per watch, enforced by Postgres so it holds across processes.
    uniqueIndex("watch_runs_active_idx")
      .on(t.watchId)
      .where(sql`${t.status} in ('running', 'waiting_approval')`),
  ],
);

/** Installed catalog servers and custom servers. Core servers need no row. */
export const mcpServers = pgTable("mcp_servers", {
  id: text("id").primaryKey(),
  /** For custom servers: the CatalogEntry-shaped spec. Null for catalog entries. */
  spec: jsonb("spec"),
  custom: boolean("custom").notNull().default(false),
  installedAt: timestamp("installed_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- phase 3: Shipyard and Discord ----------

/** A software (or plain-folder) project the crew works on in /data/workspaces/<slug>. */
export const projects = pgTable("projects", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  /** github | local */
  provider: text("provider").notNull(),
  /** "owner/name" for GitHub. */
  repo: text("repo"),
  defaultBranch: text("default_branch"),
  crewSlug: text("crew_slug").notNull().default("shipwright"),
  /** Vault ref of the GitHub token, when one is stored. */
  tokenRef: text("token_ref"),
  /** Shared secret GitHub signs webhook deliveries with. */
  webhookSecret: text("webhook_secret").notNull(),
  sandboxImage: text("sandbox_image"),
  createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  /** Crew member who reviews issue-to-PR jobs' pull requests before people see them; null = none. */
  reviewerSlug: text("reviewer_slug"),
  /** Issues given this label on GitHub become jobs automatically. */
  triggerLabel: text("trigger_label"),
  /** Issues assigned to this GitHub login become jobs automatically. */
  triggerAssignee: text("trigger_assignee"),
  /** Who automatic jobs run as (their approvals and usage): the admin who set the trigger. */
  triggerUserId: uuid("trigger_user_id").references(() => users.id, { onDelete: "set null" }),
  /** How many times a job may push fixes for failing CI before it gives up. */
  maxFixAttempts: integer("max_fix_attempts").notNull().default(3),
  /** Last signed webhook delivery; polling covers projects that have never had one. */
  webhookLastDeliveryAt: timestamp("webhook_last_delivery_at", { withTimezone: true }),
});

/** Job statuses that still hold the issue (one active job per issue). */
export const ACTIVE_JOB_STATUSES = [
  "working",
  "pr_open",
  "ci_running",
  "ci_failed",
  "reviewing",
  "addressing_review",
  "needs_input",
  "ready",
] as const;

/** Issue-to-PR jobs: a crew member works an issue into a draft PR, then follows its CI. */
export const shipyardJobs = pgTable(
  "shipyard_jobs",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    issueNumber: integer("issue_number").notNull(),
    issueTitle: text("issue_title").notNull(),
    /** Who assigned it: the conversation, approvals and usage are theirs. */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    crewSlug: text("crew_slug").notNull(),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    /** ShipyardJobStatus from @shipmate/core. */
    status: text("status").notNull().default("working"),
    /** manual | label | assignee */
    source: text("source").notNull().default("manual"),
    branch: text("branch"),
    prNumber: integer("pr_number"),
    prUrl: text("pr_url"),
    headSha: text("head_sha"),
    /** Fix attempts for failing CI so far, and the limit. */
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    reviewRounds: integer("review_rounds").notNull().default(0),
    /** approve | changes_requested, from the reviewer's last review. */
    reviewVerdict: text("review_verdict"),
    /** The reviewer's last review text, handed to the crew member addressing it. */
    reviewNotes: text("review_notes"),
    /** One line about the current state (failing checks, why it stopped). */
    detail: text("detail"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("shipyard_jobs_project_idx").on(t.projectId, t.createdAt),
    uniqueIndex("shipyard_jobs_active_idx")
      .on(t.projectId, t.issueNumber)
      .where(
        sql`${t.status} in ('working', 'pr_open', 'ci_running', 'ci_failed', 'reviewing', 'addressing_review', 'needs_input', 'ready')`,
      ),
  ],
);

/** GitHub webhook deliveries, kept for the project timeline and routed to conversations. */
export const projectEvents = pgTable(
  "project_events",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    /** X-GitHub-Delivery, so redeliveries are ignored. */
    deliveryId: text("delivery_id").unique(),
    summary: text("summary").notNull(),
    payload: jsonb("payload"),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [index("project_events_project_idx").on(t.projectId, t.createdAt)],
);

/** Which Discord channel (and webhook) each crew member speaks through. */
export const discordChannels = pgTable("discord_channels", {
  crewSlug: text("crew_slug").primaryKey(),
  channelId: text("channel_id").notNull(),
  webhookId: text("webhook_id"),
  /** Vault ref of the webhook token. */
  webhookTokenRef: text("webhook_token_ref"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Telegram chats (groups or DMs) mapped to the crew member who answers there (phase 5). */
export const telegramChats = pgTable("telegram_chats", {
  chatId: text("chat_id").primaryKey(),
  crewSlug: text("crew_slug").notNull(),
  /** The chat's title (or the person's name for a DM) when it was mapped. */
  title: text("title"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Which Slack channel each crew member speaks in (phase 5). */
export const slackChannels = pgTable("slack_channels", {
  crewSlug: text("crew_slug").primaryKey(),
  channelId: text("channel_id").notNull().unique(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- everyday life: shared lists and household profiles ----------

/** Grocery, to-do, packing and bill lists the household and the crew keep together. */
export const lists = pgTable(
  "lists",
  {
    id: id(),
    name: text("name").notNull(),
    /** grocery | todo | packing | bills | other */
    kind: text("kind").notNull().default("todo"),
    /** Null = shared with everyone on the instance; set = private to that person. */
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "cascade" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lists_owner_idx").on(t.ownerId)],
);

export const listItems = pgTable(
  "list_items",
  {
    id: id(),
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    checked: boolean("checked").notNull().default(false),
    position: integer("position").notNull().default(0),
    /** Optional due date (bills, to-dos), YYYY-MM-DD. */
    dueOn: date("due_on", { mode: "string" }),
    note: text("note"),
    /** Who added it: a person, or the person a crew member was working for. */
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    /** Slug of the crew member that added it, when one did. */
    createdByCrew: text("created_by_crew"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("list_items_list_idx").on(t.listId, t.position)],
);

/**
 * Per-person facts every crew member can use (diet, budget, timezone, schedules), so nobody
 * repeats themselves to each bot. Household-wide facts live in settings under "household".
 */
export const userProfiles = pgTable("user_profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** HouseholdProfile fields from @shipmate/core. */
  profile: jsonb("profile").notNull().default({}),
  /** Crew working for other people in the household may read it too (e.g. meal planning). */
  shared: boolean("shared").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
// ---------- phone, voice and files ----------

/** A browser or installed app subscribed to Web Push (one row per device). */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The push service URL; unique per browser profile. */
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /** "Pixel 9, Chrome", guessed from the browser; the person can tell devices apart. */
    label: text("label").notNull(),
    /** Which notifications this device gets: { approvals, watches, messages }. */
    events: jsonb("events").$type<Record<string, unknown>>().notNull().default({}),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

/** Files people attach in chat. The bytes live in <data>/files/<id>; only the uploader reads them. */
export const attachments = pgTable(
  "attachments",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    /** Set once the file is sent with a message; unsent uploads are cleaned up after a day. */
    messageId: uuid("message_id").references(() => messages.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mimeType: text("mime_type").notNull(),
    /** image | pdf | text */
    kind: text("kind").notNull(),
    size: integer("size").notNull(),
    /** Text pulled out of a PDF or text file, passed to the model as text. */
    text: text("text"),
    createdAt: createdAt(),
  },
  (t) => [index("attachments_conversation_idx").on(t.conversationId)],
);

// ---------- document library ----------

/**
 * Papers the household keeps for the crew to look things up in: manuals, policies, school
 * letters. Owner null = shared with everyone; set = private to that person (like lists).
 */
export const documents = pgTable(
  "documents",
  {
    id: id(),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "cascade" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    /** pdf | text */
    kind: text("kind").notNull(),
    size: integer("size").notNull(),
    /** Characters of readable text, and how many passages it was split into. */
    chars: integer("chars").notNull().default(0),
    parts: integer("parts").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("documents_owner_idx").on(t.ownerId)],
);

/** A document's text in passages, searched with Postgres full-text search. */
export const documentChunks = pgTable(
  "document_chunks",
  {
    id: id(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    text: text("text").notNull(),
  },
  (t) => [index("document_chunks_doc_idx").on(t.documentId, t.position)],
);

// ---------- saved prompts ----------

/** Messages people send often, picked from the "/" menu in chat. Owner null = for everyone. */
export const savedPrompts = pgTable(
  "saved_prompts",
  {
    id: id(),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "cascade" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("saved_prompts_owner_idx").on(t.ownerId)],
);

// ---------- hosted apps ----------

/**
 * Apps from chats, each at its own address (`/apps/<slug>`). `html` is the whole page the app
 * runs as, built by the web app with React and Tailwind inside; it is always served in a locked
 * frame, never as a page of this site.
 */
export const hostedApps = pgTable(
  "hosted_apps",
  {
    id: id(),
    slug: text("slug").notNull().unique(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    appKey: text("app_key").notNull(),
    messageId: uuid("message_id"),
    title: text("title").notNull(),
    html: text("html").notNull(),
    /** Normalized PNG. Keep the creator's choice across new AI builds. */
    generatedIcon: text("generated_icon"),
    customIcon: text("custom_icon"),
    /** "link" (anyone with the link) or "members" (signed in here). */
    access: text("access").notNull().default("link"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("hosted_apps_owner_idx").on(t.ownerId)],
);

/**
 * Apps an agent built as files and published to a chat (`publish_app`): the files bundled into
 * one page, shown on the reply like an app written in a code block.
 */
export const publishedApps = pgTable(
  "published_apps",
  {
    id: id(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    /** The reply it shows on; null until that reply is saved. */
    messageId: uuid("message_id").references(() => messages.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    crewSlug: text("crew_slug").notNull(),
    title: text("title").notNull(),
    html: text("html").notNull(),
    /** Files that went into it. */
    files: integer("files").notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [index("published_apps_conversation_idx").on(t.conversationId)],
);

// ---------- custom themes ----------

/**
 * Custom themes (colors, logo, words, crew voice) built with the Captain or imported from a
 * file. Everyone on the instance can use any of them; people pick one in their preferences.
 */
export const themes = pgTable("themes", {
  id: id(),
  name: text("name").notNull(),
  /** CustomThemeSpec from @shipmate/core, checked before it is stored. */
  spec: jsonb("spec").notNull(),
  createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Owner-only server log. Keep long-lived history separate from live connector
// state and the small, agent-visible recent activity preview.
export const serverJournal = pgTable(
  "server_journal",
  {
    id: id(),
    hostId: text("host_id").notNull(),
    kind: text("kind", {
      enum: ["issue", "escalation", "recovery", "repair", "note", "notice", "legacy"],
    }).notNull(),
    at: timestamp("at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true, precision: 3 }),
    target: text("target"),
    code: text("code"),
    severity: text("severity", { enum: ["critical", "warning"] }),
    summary: text("summary").notNull(),
    detail: text("detail"),
    outcome: text("outcome"),
    issueId: uuid("issue_id"),
  },
  (t) => [
    index("server_journal_page").on(t.hostId, t.at, t.id),
    index("server_journal_issue")
      .on(t.hostId, t.issueId, t.at, t.id)
      .where(sql`${t.issueId} is not null`),
    uniqueIndex("server_journal_open")
      .on(t.hostId, t.target, t.code)
      .where(sql`${t.kind} = 'issue' and ${t.endedAt} is null`),
  ],
);

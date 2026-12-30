import {
  CODEX_PROVIDER,
  type CrewBackend,
  CURSOR_PROVIDER,
  DEFAULT_MODEL,
  GEMINI_PROVIDER,
} from "@shipmate/core";
import { type CrewFolder, splitModelRef } from "@shipmate/crew";

/**
 * Backup models: when a crew member's model hits a usage or rate limit (a Claude or ChatGPT
 * plan's 5-hour or weekly limit, an API key's quota or rate limit, credits used up), the turn
 * runs again on the next backup model, on whatever engine that model runs on, and the chat gets
 * a short note. A model that hit its limit is skipped until its limit resets, so later messages
 * go straight to the backup.
 */

/** Plan limits, quotas and used-up credits, as Claude Code, Codex, Cursor, Gemini and APIs word them. */
const USAGE_LIMIT =
  /usage[ _]limit|hit your (usage |weekly |session )?limit|limit (has been )?reached|(5-hour|weekly|session|daily|monthly) limit|out of (credits|quota)|insufficient[ _]quota|exceeded your (current )?quota|quota (exceeded|exhausted)|resource[ _]exhausted|terminalquotaerror|credit balance is too low|insufficient (credits|balance)|requires more credits|\b402\b|payment required/i;
/** Temporary rate limits, already retried (see MODEL_RETRY) by the time they get here. */
const RATE_LIMIT = /\b429\b|rate[ _-]?limit|too many requests/i;

/** With no reset time given: how long a model is skipped after each kind of limit. */
const USAGE_PAUSE_MS = 60 * 60 * 1000;
const RATE_PAUSE_MS = 2 * 60 * 1000;
/** Never skip a model for longer than this, whatever a message says. */
const MAX_PAUSE_MS = 8 * 24 * 60 * 60 * 1000;

export interface LimitHit {
  kind: "usage" | "rate";
  /** Epoch ms when the model is tried again. */
  until: number;
}

/** A model's usage limit, with the reset time its engine reported (epoch ms) when it did. */
export class UsageLimitError extends Error {
  constructor(
    message: string,
    readonly resetsAt: number | null = null,
  ) {
    super(message);
    this.name = "UsageLimitError";
  }
}

/**
 * Claude Code says it is at the plan's limit as its reply ("Claude AI usage limit reached|…",
 * "You've hit your limit · resets 7pm"), sometimes without flagging an error.
 */
export function isClaudeLimitReply(text: string): boolean {
  const t = text.trim();
  return (
    t.length < 400 &&
    /^(claude ai usage limit reached|you['’]ve hit your (usage |weekly |session )?limit|you['’]re out of extra usage)/i.test(
      t,
    )
  );
}

/** Every text an error carries: its message, a provider's raw text, a partial reply. */
function textsOf(err: unknown): string[] {
  if (!(err instanceof Error)) return typeof err === "string" ? [err] : [];
  const e = err as Error & { detail?: unknown; partial?: unknown };
  return [e.message, e.detail, e.partial].filter((t): t is string => typeof t === "string");
}

/**
 * Whether `err` is a usage or rate limit, and until when to skip the model. Uses a reset time
 * the message gives (Claude Code's `|<epoch>` or "resets in 3 hours", Codex's "try again in 158
 * min"), else a default pause.
 */
export function limitHitOf(
  err: unknown,
  now = Date.now(),
  resetsAt?: number | null,
): LimitHit | undefined {
  const texts = textsOf(err);
  const all = texts.join("\n");
  // A chat too long for the model also says "limit" in places; it is not this.
  if (/context (window|length)|too long for|maximum context|prompt is too long/i.test(all)) {
    return undefined;
  }
  const kind =
    err instanceof UsageLimitError || USAGE_LIMIT.test(all)
      ? "usage"
      : RATE_LIMIT.test(all)
        ? "rate"
        : undefined;
  if (!kind) return undefined;
  const given =
    resetsAt ?? (err instanceof UsageLimitError ? err.resetsAt : null) ?? resetOf(all, now);
  const pause = kind === "usage" ? USAGE_PAUSE_MS : RATE_PAUSE_MS;
  const until = given && given > now ? Math.min(given, now + MAX_PAUSE_MS) : now + pause;
  return { kind, until };
}

/** A reset time named in a limit message, as epoch ms. */
export function resetOf(text: string, now = Date.now()): number | undefined {
  // Claude Code: "Claude AI usage limit reached|1765220400" (Unix seconds).
  const epoch = /limit reached\|(\d{10,13})/i.exec(text)?.[1];
  if (epoch) {
    const n = Number(epoch);
    return n < 1e12 ? n * 1000 : n;
  }
  // "try again in ~158 min", "resets in about 3 hours", "retry in 45s", "in 2 days".
  const rel =
    /(?:try again|retry|resets?|available again)\s+in\s+(?:~|about\s+)?(\d+(?:\.\d+)?)\s*(s|sec|second|m|min|minute|h|hr|hour|d|day)s?\b/i.exec(
      text,
    );
  if (rel?.[1] && rel[2]) {
    const unit = rel[2].toLowerCase();
    const ms = unit.startsWith("s")
      ? 1000
      : unit.startsWith("m")
        ? 60_000
        : unit.startsWith("h")
          ? 3_600_000
          : 86_400_000;
    return now + Number(rel[1]) * ms;
  }
  return undefined;
}

/**
 * Remembers which models are at their limit, by model ref (`claude-code/opus`, `chatgpt/gpt-6-sol`).
 * In memory: after a restart every model is tried again, which costs at most one failed call.
 */
export class ModelLimits {
  #until = new Map<string, LimitHit>();

  constructor(private readonly now: () => number = Date.now) {}

  mark(ref: string, hit: LimitHit) {
    this.#until.set(ref, hit);
  }

  /** The limit `ref` is still under, if any. */
  limited(ref: string): LimitHit | undefined {
    const hit = this.#until.get(ref);
    if (!hit) return undefined;
    if (hit.until <= this.now()) {
      this.#until.delete(ref);
      return undefined;
    }
    return hit;
  }

  clear(ref: string) {
    this.#until.delete(ref);
  }
}

/** The engine a model runs on: its own CLI for subscription models, else OpenCode. */
export function backendForModel(ref: string): CrewBackend {
  const provider = splitModelRef(ref)?.provider;
  if (provider === "claude-code") return "claude-code-cli";
  if (provider === CODEX_PROVIDER) return "codex-cli";
  if (provider === CURSOR_PROVIDER) return "cursor-cli";
  if (provider === GEMINI_PROVIDER) return "gemini-cli";
  return "opencode";
}

/** The crew member's folder as it runs on `ref` (a backup): that model, on that model's engine. */
export function onBackupModel(folder: CrewFolder, ref: string): CrewFolder {
  return {
    ...folder,
    manifest: { ...folder.manifest, model: ref, backend: backendForModel(ref) },
  };
}

/**
 * The models to try, in order: the crew member's own (as it really runs), then its backups (or
 * the crew default's when it has none). `default` means the crew default model; repeats go.
 */
export function modelChain(options: {
  primary: string;
  own: string[];
  crewDefault: string[];
  defaultModel: string;
}): string[] {
  const backups = options.own.length ? options.own : options.crewDefault;
  const out: string[] = [];
  for (const ref of [options.primary, ...backups]) {
    const real = ref === DEFAULT_MODEL ? options.defaultModel : ref;
    if (real && !out.includes(real)) out.push(real);
  }
  return out;
}

/** "Claude Code · opus" style name for a note: the model id, with where it runs. */
export function modelLabel(ref: string): string {
  const r = splitModelRef(ref);
  if (!r) return ref;
  const where: Record<string, string> = {
    "claude-code": "Claude plan",
    [CODEX_PROVIDER]: "Codex",
    [CURSOR_PROVIDER]: "Cursor",
    [GEMINI_PROVIDER]: "Gemini CLI",
    chatgpt: "ChatGPT plan",
    anthropic: "Anthropic",
    openai: "OpenAI",
    openrouter: "OpenRouter",
    google: "Google",
    xai: "xAI",
  };
  const place = where[r.provider];
  return place ? `${r.id} (${place})` : ref;
}

/** "about 3 hours", "about 20 minutes", "a minute or two": how long until `at`. */
export function waitLabel(at: number, now = Date.now()): string {
  const min = Math.max(0, Math.round((at - now) / 60_000));
  if (min < 3) return "a minute or two";
  if (min < 90) return `about ${min} minutes`;
  const hours = Math.round(min / 60);
  if (hours < 36) return `about ${hours} hours`;
  return `about ${Math.round(hours / 24)} days`;
}

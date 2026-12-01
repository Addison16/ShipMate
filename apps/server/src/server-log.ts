import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import type { LogLineDto, RestartDto } from "@shipmate/core";

/** One file holds this much before it is moved aside; two files are kept. */
const MAX_BYTES = 2 * 1024 * 1024;
/** Starts remembered on the Logs page. */
const MAX_RESTARTS = 50;

/** pino's numeric levels. */
const LEVELS: Record<number, LogLineDto["level"]> = {
  10: "trace",
  20: "debug",
  30: "info",
  40: "warn",
  50: "error",
  60: "fatal",
};

const SECRET_KEY =
  "password|passwd|passphrase|secret|token|api[_-]?key|apikey|authorization|cookie|set-cookie|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key";
/** A field whose whole value is secret, whatever it looks like. */
const SECRET_FIELD = new RegExp(`^(?:${SECRET_KEY})$`, "i");
/** `password="two words"`, `token='x'` in free text: the whole quoted value. */
const QUOTED = new RegExp(`\\b((?:${SECRET_KEY})["']?\\s*[:=]\\s*)(["'])[^"']*\\2`, "gi");
/** `password=hunter2`, `Authorization: Basic …` in free text: up to the end of the line. */
const HEADER = /\b((?:authorization|cookie|set-cookie)\s*:\s*)[^\n]+/gi;
const BARE = new RegExp(
  `\\b((?:${SECRET_KEY})["']?\\s*[:=]\\s*)(?!\\[hidden\\])[^\\s"',;&}]+`,
  "gi",
);

/** Hide keys and passwords in free text (a message, an error, a stack). */
export function redactText(text: string): string {
  return (
    text
      .replace(HEADER, "$1[hidden]")
      .replace(QUOTED, "$1$2[hidden]$2")
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, "$1 [hidden]")
      .replace(BARE, "$1[hidden]")
      // Provider and app keys by their look.
      .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "sk-[hidden]")
      .replace(/\bshipmate_[A-Za-z0-9_-]{8,}/g, "shipmate_[hidden]")
      .replace(/\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]{10,}/g, "$1[hidden]")
      .replace(/\bxox[abposr]-[A-Za-z0-9-]{8,}/g, "xox-[hidden]")
      .replace(/\bxapp-[A-Za-z0-9-]{8,}/g, "xapp-[hidden]")
      .replace(/\bAIza[A-Za-z0-9_-]{20,}/g, "AIza[hidden]")
      // Telegram bot tokens, which also sit in its API addresses.
      .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}/g, "[hidden bot token]")
      // user:password@ in an address.
      .replace(/(\/\/[^/\s:@]+:)[^@\s/]+@/g, "$1[hidden]@")
  );
}

function redactValue(value: unknown, key: string | null): unknown {
  if (key !== null && SECRET_FIELD.test(key) && value !== null && value !== "") return "[hidden]";
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map((v) => redactValue(v, null));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactValue(v, k)]));
  }
  return value;
}

/**
 * Hide keys and passwords before a line is kept, so the Logs page and its download are safe to
 * paste into a chat or an issue. A JSON log line is redacted field by field (a secret field's
 * whole value, and the text of every string), so it stays valid JSON.
 */
export function redact(line: string): string {
  const nl = line.endsWith("\n") ? "\n" : "";
  const body = nl ? line.slice(0, -1) : line;
  if (body.startsWith("{")) {
    try {
      return JSON.stringify(redactValue(JSON.parse(body), null)) + nl;
    } catch {
      // Not JSON after all: treated as text.
    }
  }
  return redactText(body) + nl;
}

/**
 * Shipmate's own log, kept in the data folder so it outlives a restart or a crash: every line
 * the server logs still goes to the container's output, and a copy (with keys hidden) goes to
 * /data/logs/shipmate.log for Settings > Logs. Writes are synchronous, so the line that says why
 * Shipmate is stopping is on disk before it stops.
 */
export class ServerLog {
  readonly dir: string;
  readonly #file: string;
  readonly #old: string;
  readonly #restarts: string;
  #fd: number | null = null;
  #size = 0;

  constructor(dataDir: string) {
    this.dir = join(dataDir, "logs");
    mkdirSync(this.dir, { recursive: true });
    this.#file = join(this.dir, "shipmate.log");
    this.#old = join(this.dir, "shipmate.1.log");
    this.#restarts = join(this.dir, "restarts.jsonl");
  }

  /** The stream pino writes to: the container's output, and the file. */
  readonly stream = {
    write: (line: string) => {
      process.stdout.write(line);
      this.append(line);
    },
  };

  /** Keep one line (already ending in a newline) in the file. */
  append(line: string): void {
    try {
      if (this.#fd === null) {
        this.#fd = openSync(this.#file, "a");
        this.#size = existsSync(this.#file) ? statSync(this.#file).size : 0;
      }
      const text = redact(line.endsWith("\n") ? line : `${line}\n`);
      if (this.#size + text.length > MAX_BYTES) this.#rotate();
      writeSync(this.#fd as number, text);
      this.#size += Buffer.byteLength(text);
    } catch {
      // A full or read-only disk must not stop the server; the container output still has it.
    }
  }

  #rotate() {
    if (this.#fd !== null) closeSync(this.#fd);
    renameSync(this.#file, this.#old);
    this.#fd = openSync(this.#file, "a");
    this.#size = 0;
  }

  close(): void {
    if (this.#fd !== null) closeSync(this.#fd);
    this.#fd = null;
  }

  /** The newest lines, oldest first; `problems` keeps warnings and errors only. */
  lines(options: { limit?: number; problems?: boolean } = {}): LogLineDto[] {
    const limit = options.limit ?? 300;
    const all = [this.#old, this.#file].flatMap((f) => read(f).split("\n"));
    const out: LogLineDto[] = [];
    for (let i = all.length - 1; i >= 0 && out.length < limit; i--) {
      const raw = all[i];
      if (!raw) continue;
      const line = parse(raw);
      if (options.problems && !PROBLEM.has(line.level)) continue;
      out.push(line);
    }
    return out.reverse();
  }

  /** Both files as plain text, for Download. */
  text(): string {
    return [this.#old, this.#file]
      .map(read)
      .join("")
      .split("\n")
      .filter(Boolean)
      .map((raw) => {
        const l = parse(raw);
        return `${l.time ?? ""} ${l.level.toUpperCase()} ${l.message}${l.detail ? `\n${l.detail}` : ""}`;
      })
      .join("\n");
  }

  /** Note one start of Shipmate, and how the run before it ended. */
  recordStart(start: Omit<RestartDto, "at">): void {
    try {
      const entry: RestartDto = { at: new Date().toISOString(), ...start };
      if (entry.detail) entry.detail = redact(entry.detail);
      const kept = this.restarts()
        .reverse()
        .slice(-(MAX_RESTARTS - 1));
      writeFileSync(
        this.#restarts,
        [...kept, entry].map((r) => JSON.stringify(r)).join("\n") + "\n",
      );
    } catch {}
  }

  /** Starts of Shipmate, newest first. */
  restarts(): RestartDto[] {
    return read(this.#restarts)
      .split("\n")
      .filter(Boolean)
      .flatMap((raw) => {
        try {
          return [JSON.parse(raw) as RestartDto];
        } catch {
          return [];
        }
      })
      .reverse();
  }

  /** For tests and for lines from before the server's logger exists. */
  appendText(level: LogLineDto["level"], message: string): void {
    this.append(JSON.stringify({ level: LEVEL_NUM[level], time: Date.now(), msg: message }));
  }
}

const PROBLEM = new Set<LogLineDto["level"]>(["warn", "error", "fatal"]);
const LEVEL_NUM = Object.fromEntries(
  Object.entries(LEVELS).map(([n, l]) => [l, Number(n)]),
) as Record<LogLineDto["level"], number>;

function read(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** One pino JSON line as the Logs page shows it; anything else as plain info text. */
function parse(raw: string): LogLineDto {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw);
  } catch {
    return { time: null, level: "info", message: raw };
  }
  const level = LEVELS[Number(o.level)] ?? "info";
  const time = typeof o.time === "number" ? new Date(o.time).toISOString() : null;
  const err = o.err as { type?: string; message?: string; stack?: string } | undefined;
  const req = o.req as { method?: string; url?: string } | undefined;
  const res = o.res as { statusCode?: number } | undefined;
  let message = typeof o.msg === "string" ? o.msg : "";
  if (req?.method && req.url) message = `${message} ${req.method} ${req.url}`.trim();
  if (res?.statusCode) message = `${message} → ${res.statusCode}`;
  if (err?.message && !message.includes(err.message)) message = `${message}: ${err.message}`;
  const extra: string[] = [];
  if (err?.stack) extra.push(err.stack);
  for (const [k, v] of Object.entries(o)) {
    if (["level", "time", "pid", "hostname", "msg", "err", "req", "res", "reqId"].includes(k)) {
      continue;
    }
    if (k === "responseTime") continue;
    extra.push(`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  }
  return {
    time,
    level,
    message: message || "(no message)",
    ...(extra.length ? { detail: extra.join("\n") } : {}),
  };
}

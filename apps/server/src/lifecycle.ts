import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * How Shipmate's last run ended, so chats a restart cut off can say why: "clean" when it was
 * stopped on purpose (an update, a restart), "unexpected" when it never got to stop (a crash, or
 * the container ran out of memory), "unknown" on a first start or after a version that did not
 * keep track, "restored" after a backup was restored (the chats are the backup's, so nothing in
 * them is picked back up).
 */
export interface LastStop {
  kind: "clean" | "unexpected" | "unknown" | "restored";
  /** What went wrong, when Shipmate saw the error that stopped it. */
  detail?: string;
}

/** Holds the start time while running and "stopped" after a clean stop; a time at the next start means a crash. */
const RUNNING = ".running";
/** The error that made the server stop, written as it went down. */
const CRASH = ".last-crash";

/** Read how the last run ended, and mark this one as running. */
export function startRun(dataDir: string): LastStop {
  const was = read(join(dataDir, RUNNING));
  const crash = read(join(dataDir, CRASH));
  rmSync(join(dataDir, CRASH), { force: true });
  try {
    writeFileSync(join(dataDir, RUNNING), new Date().toISOString());
  } catch {
    // A read-only data folder fails elsewhere, loudly; this is only for the note.
  }
  if (was === null) return { kind: crash ? "unexpected" : "unknown", ...detail(crash) };
  if (was === "stopped") return { kind: "clean" };
  if (was === "restored") return { kind: "restored" };
  return { kind: "unexpected", ...detail(crash) };
}

/** Mark the run as stopped on purpose: SIGTERM from `docker stop` or an update, or a restore. */
export function stopRun(dataDir: string, why: "stopped" | "restored" = "stopped"): void {
  try {
    writeFileSync(join(dataDir, RUNNING), why);
  } catch {}
}

/** Keep the error that is about to stop the server, for the note at the next start. */
export function recordCrash(dataDir: string, err: unknown): void {
  try {
    writeFileSync(join(dataDir, CRASH), describe(err).slice(0, 2000));
  } catch {}
}

export function describe(err: unknown): string {
  if (err instanceof Error) return err.stack ?? `${err.name}: ${err.message}`;
  return String(err);
}

function read(file: string): string | null {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
}

function detail(crash: string | null): { detail?: string } {
  return crash ? { detail: crash } : {};
}

/**
 * Errors from a connection that went away mid-write (a phone that closed the app, a CLI that
 * exited early). They hurt nobody else, so they must never take the whole server down.
 */
export function isConnectionError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return (
    typeof code === "string" &&
    [
      "EPIPE",
      "ECONNRESET",
      "ECONNABORTED",
      "ERR_STREAM_DESTROYED",
      "ERR_STREAM_WRITE_AFTER_END",
      "ERR_STREAM_PREMATURE_CLOSE",
    ].includes(code)
  );
}

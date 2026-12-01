import type { LogLineDto, LogsDto, RestartDto } from "@shipmate/core";
import { request } from "../api.js";

export const logsApi = {
  get: (problems: boolean) => request<LogsDto>("GET", `/api/logs?problems=${problems ? 1 : 0}`),
};

/** Where the browser downloads the whole log (a plain link; the session cookie authorizes it). */
export const LOG_DOWNLOAD_URL = "/api/logs/download";

export const RESTART_LABEL: Record<RestartDto["kind"], string> = {
  clean: "Restarted",
  unexpected: "Stopped unexpectedly",
  unknown: "Started",
  restored: "Restarted after a restore",
};

/** What a start means, in a few words. */
export function restartHint(r: RestartDto): string {
  switch (r.kind) {
    case "clean":
      return "Stopped on purpose, by an update or a restart.";
    case "unexpected":
      return r.detail
        ? "It crashed. The error is below."
        : "No error was recorded, so it was most likely stopped from outside, such as the container running out of memory.";
    case "restored":
      return "A backup was restored.";
    default:
      return "First start, or the version before did not keep track.";
  }
}

/** The lines as plain text, for Copy. */
export function logText(lines: LogLineDto[]): string {
  return lines
    .map(
      (l) =>
        `${l.time ?? ""} ${l.level.toUpperCase()} ${l.message}${l.detail ? `\n${l.detail}` : ""}`,
    )
    .join("\n");
}

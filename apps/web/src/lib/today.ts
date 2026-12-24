import type { ServerDetail, TaskDto, WatchDto } from "@shipmate/core";
import { isOpenTask } from "@shipmate/core";

/** How far back the Today screen looks for results. */
const DAY_MS = 24 * 60 * 60_000;
const SEEN_KEY = "shipmate:today-seen";

/** Something that finished: a routine's latest run or a background task. */
export interface TodayResult {
  key: string;
  title: string;
  crewSlug: string;
  crewName: string | null;
  at: string;
  failed: boolean;
  /** The start of what was reported, without Markdown marks. */
  text: string;
  path: string;
  /** Set for a routine, which can run again. */
  watchId: string | null;
}

export interface ServerAlert {
  key: string;
  hostId: string;
  host: string;
  title: string;
  detail: string;
  critical: boolean;
}

/** The first words of a reply as one plain line. */
export function plainStart(text: string, max = 220): string {
  const line = text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/^[ \t|:-]+$/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/[ \t]*\|[ \t]*/g, " ")
    .split("\n")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    // Lines run on after a full stop and are set apart otherwise, as in a list.
    .reduce(
      (all, part) => (all ? `${all}${/[.!?:;,]$/.test(all) ? " " : " · "}${part}` : part),
      "",
    );
  return line.length > max ? `${line.slice(0, max).trimEnd()}…` : line;
}

/** Results of the last day, newest first: this person's own routines and tasks. */
export function todayResults(
  watches: readonly WatchDto[],
  tasks: readonly TaskDto[],
  userId: string,
  now = Date.now(),
): TodayResult[] {
  const results: TodayResult[] = [];
  for (const w of watches) {
    const run = w.lastRun;
    if (w.owner.id !== userId || !run?.finishedAt) continue;
    results.push({
      key: `w:${run.id}`,
      title: w.name,
      crewSlug: w.crewSlug,
      crewName: null,
      at: run.finishedAt,
      failed: run.status === "failed",
      text: plainStart((run.status === "failed" ? run.error : run.output) ?? ""),
      path: run.conversationId ? `/bridge/${run.conversationId}` : `/watches/${w.id}`,
      watchId: w.id,
    });
  }
  for (const t of tasks) {
    if (isOpenTask(t.status) || t.status === "stopped" || !t.finishedAt) continue;
    results.push({
      key: `t:${t.id}`,
      title: t.title,
      crewSlug: t.crew.slug,
      crewName: t.crew.name,
      at: t.finishedAt,
      failed: t.status === "failed",
      text: plainStart((t.status === "failed" ? t.error : t.resultPreview) ?? ""),
      path: `/bridge/${t.conversationId}`,
      watchId: null,
    });
  }
  return results
    .filter((r) => now - Date.parse(r.at) < DAY_MS)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** What is wrong on the connected servers, worst first. */
export function serverAlerts(hosts: readonly ServerDetail[]): ServerAlert[] {
  const alerts = hosts.flatMap((h): ServerAlert[] => {
    // What an offline server last reported may no longer hold; that it is silent is the news.
    if (!h.online)
      return h.lastSeen
        ? [
            {
              key: `${h.id}:offline`,
              hostId: h.id,
              host: h.name,
              title: "Not reporting",
              detail: "Shipmate has not heard from this server lately.",
              critical: true,
            },
          ]
        : [];
    return h.findings
      .filter((f) => f.severity !== "info")
      .map((f, i) => ({
        key: `${h.id}:${f.issueId ?? `${f.code}:${f.target}:${i}`}`,
        hostId: h.id,
        host: h.name,
        title: f.title,
        detail: f.evidence,
        critical: f.severity === "critical",
      }));
  });
  return alerts.sort((a, b) => Number(b.critical) - Number(a.critical));
}

/** When Today was last open on this device, so newer results are marked. */
export function lastSeen(): number {
  try {
    return Number(localStorage.getItem(SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
}
export function markSeen(now = Date.now()): void {
  try {
    localStorage.setItem(SEEN_KEY, String(now));
  } catch {
    // Private browsing: everything recent simply stays marked as new.
  }
}

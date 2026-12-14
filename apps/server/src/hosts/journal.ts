import { randomUUID } from "node:crypto";
import type {
  ServerDetail,
  ServerFinding,
  ServerJournalEntry,
  ServerJournalPage,
} from "@shipmate/core";
import { type Db, serverJournal as log } from "@shipmate/db";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { HttpError } from "../auth.js";
import { IncidentTracker, incidentKey, offlineFinding, type Reading } from "./monitor.js";

export const JournalQuery = z
  .object({
    filter: z.enum(["all", "open", "cleared", "repairs", "issues"]).default("all"),
    issueId: z.string().uuid().optional(),
    month: z
      .string()
      .regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/)
      .optional(),
    q: z.string().trim().max(140).optional(),
    before: z
      .string()
      .max(80)
      .refine((value) => {
        const [at, id, ...extra] = value.split("_");
        return (
          !extra.length &&
          z.string().datetime().safeParse(at).success &&
          z.string().uuid().safeParse(id).success
        );
      })
      .optional(),
  })
  .strict();
type Query = z.infer<typeof JournalQuery>;
type Row = typeof log.$inferSelect;
type NewRow = typeof log.$inferInsert;

function entry({ hostId: _, code: __, at, endedAt, ...rest }: Row): ServerJournalEntry {
  return { ...rest, at: at.toISOString(), endedAt: endedAt?.toISOString() ?? null };
}

function finding(row: Row): ServerFinding {
  const { code, target, severity } = row;
  if (!code || !target || !severity) throw new Error("Incomplete server issue");
  return { code, target, severity, title: row.summary, evidence: row.detail ?? "", advice: "" };
}

// A missing or incomplete first report after a reconnect cannot confirm
// recovery of a condition diagnosed by comparing consecutive reports.
function needsBaseline(f: ServerFinding, reading: Reading, previous?: Reading) {
  const r = reading.report;
  const before = previous?.report;
  const same =
    before &&
    before.policy === r.policy &&
    before.version === r.version &&
    (r.uptimeSeconds ?? Infinity) >= (before.uptimeSeconds ?? 0);
  switch (f.code) {
    case "cpu":
      return (
        (r.cpuPercent ?? 0) >= (r.cpuLimit ?? 95) && (!same || before.cpuPercent === undefined)
      );
    case "load":
      return (
        !!r.cpuCount &&
        (r.load ?? 0) >= 2 * r.cpuCount &&
        (!same ||
          before.cpuCount !== r.cpuCount ||
          before.load === undefined ||
          reading.findings.some((i) => i.code === "cpu"))
      );
    case "memory":
      return (
        !!r.totalMiB &&
        (r.availableMiB ?? Infinity) <=
          Math.max(
            Math.min(r.totalMiB * 0.03, 1024),
            r.memoryLimit
              ? (r.totalMiB * (100 - r.memoryLimit)) / 100
              : Math.min(r.totalMiB * 0.1, 4096),
          ) &&
        (!same || before.availableMiB === undefined || !before.totalMiB)
      );
    case "restarting":
    case "crash_loop": {
      const work = r.targets.find((t) => t.name === f.target);
      const old = same ? before.targets.find((t) => t.name === f.target) : undefined;
      return (
        !old ||
        old.identity !== work?.identity ||
        (f.code === "crash_loop" && old.restarts === undefined)
      );
    }
    default:
      return false;
  }
}

/** Kept outside managedHosts, which is read during every dashboard refresh.
 * Only changes are written. Open rows survive a process restart. */
export class ServerJournal {
  private pending = new Map<string, Promise<void>>();
  constructor(private db: Db) {}

  /** Join only live warnings on the owner dashboard. Never add IDs to agent reports. */
  async linkFindings(hosts: ServerDetail[]) {
    const flagged = hosts.filter((h) => h.findings.some((f) => f.severity !== "info"));
    if (!flagged.length) return;
    const rows = await this.db
      .select({ id: log.id, host: log.hostId, target: log.target, code: log.code })
      .from(log)
      .where(
        and(
          inArray(
            log.hostId,
            flagged.map((h) => h.id),
          ),
          eq(log.kind, "issue"),
          isNull(log.endedAt),
        ),
      );
    const ids = new Map(
      rows.map((row) => [JSON.stringify([row.host, row.target, row.code]), row.id]),
    );
    for (const host of flagged) {
      host.findings = host.findings.map((f) => {
        const issueId =
          f.severity !== "info" && ids.get(JSON.stringify([host.id, f.target, f.code]));
        return issueId ? { ...f, issueId } : f;
      });
    }
  }

  async issue(hostId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(log)
      .where(and(eq(log.hostId, hostId), eq(log.kind, "issue"), eq(log.id, id)));
    if (!row) throw new HttpError(404, "No such issue for this server.");
    return entry(row);
  }

  async importRecent(hostId: string, items: ServerDetail["history"]) {
    if (!items.length) return;
    const [exists] = await this.db
      .select({ id: log.id })
      .from(log)
      .where(eq(log.hostId, hostId))
      .limit(1);
    if (exists) return;
    // The previous summaries had no incident IDs. Do not guess their resolution.
    await this.db.insert(log).values(
      items.map(
        ({ at, kind, summary }): NewRow => ({
          hostId,
          at: new Date(at),
          kind: "legacy",
          summary,
          outcome: kind,
        }),
      ),
    );
  }

  sample(hostId: string, reading?: Reading, previous?: Reading) {
    const at = new Date(reading?.at ?? Date.now());
    const task = (this.pending.get(hostId) ?? Promise.resolve())
      .catch(() => {})
      .then(() => this.record(hostId, at, reading, previous));
    this.pending.set(hostId, task);
    return task.finally(() => {
      if (this.pending.get(hostId) === task) this.pending.delete(hostId);
    });
  }

  private async record(hostId: string, at: Date, reading?: Reading, previous?: Reading) {
    const open = await this.db
      .select()
      .from(log)
      .where(and(eq(log.hostId, hostId), eq(log.kind, "issue"), isNull(log.endedAt)));
    const active = reading?.findings ?? [offlineFinding];
    if (!open.length && !active.some((f) => f.severity !== "info")) return;
    const prior = new Map(open.map((row) => [incidentKey(finding(row)), row]));
    const tracker = new IncidentTracker(open.map(finding));
    const { raised, resolved } = tracker.sample(active, reading?.report);
    const insert: NewRow[] = [];
    const close: string[] = [];
    const updates: { id: string; severity: "critical" | "warning" }[] = [];
    for (const item of active) {
      const row = prior.get(incidentKey(item));
      if (row && item.severity !== "info" && row.severity !== item.severity)
        updates.push({ id: row.id, severity: item.severity });
    }
    for (const item of raised) {
      if (item.severity === "info") continue;
      const row = prior.get(incidentKey(item));
      insert.push({
        hostId,
        at,
        kind: row ? "escalation" : "issue",
        issueId: row?.id ?? null,
        code: item.code,
        target: item.target,
        severity: item.severity,
        summary: item.title,
        detail: `${item.severity === "critical" ? "Critical" : "Warning"} · ${item.evidence} ${item.advice}`,
      });
    }
    for (const item of resolved) {
      if (reading && needsBaseline(item, reading, previous)) continue;
      const row = prior.get(incidentKey(item));
      if (!row) continue;
      close.push(row.id);
      insert.push({
        hostId,
        at,
        kind: "recovery",
        target: item.target,
        code: item.code,
        summary: item.title,
        issueId: row.id,
        detail: `First flagged ${row.at.toISOString().slice(0, 16).replace("T", " ")} UTC. A later report confirmed it cleared.`,
      });
    }
    if (!insert.length && !updates.length) return;
    await this.db.transaction(async (tx) => {
      if (close.length) await tx.update(log).set({ endedAt: at }).where(inArray(log.id, close));
      for (const update of updates)
        await tx.update(log).set({ severity: update.severity }).where(eq(log.id, update.id));
      if (insert.length) await tx.insert(log).values(insert);
    });
  }

  // Automatic starts are triggered specifically by a nonzero exit. Capture its
  // ID before the asynchronous checks so a later failure cannot claim this action.
  async exitIssue(hostId: string, target: string, at: number) {
    const [row] = await this.db
      .select({ id: log.id })
      .from(log)
      .where(
        and(
          eq(log.hostId, hostId),
          eq(log.target, target),
          eq(log.code, "exit"),
          eq(log.kind, "issue"),
          isNull(log.endedAt),
          lte(log.at, new Date(at)),
        ),
      );
    return row?.id;
  }

  async attempt(hostId: string, id: string, target: string, summary: string, issueId?: string) {
    // A manual action can only be attributed unambiguously when one issue is open.
    if (!issueId && target !== "server") {
      const matches = await this.db
        .select({ id: log.id })
        .from(log)
        .where(
          and(
            eq(log.hostId, hostId),
            eq(log.target, target),
            eq(log.kind, "issue"),
            isNull(log.endedAt),
          ),
        )
        .limit(2);
      if (matches.length === 1) issueId = matches[0]?.id;
    }
    await this.db.insert(log).values({ hostId, id, target, kind: "repair", summary, issueId });
  }
  async result(hostId: string, id: string, outcome: string) {
    await this.db
      .update(log)
      .set({ outcome, endedAt: new Date() })
      .where(and(eq(log.id, id), eq(log.hostId, hostId), eq(log.kind, "repair")));
  }
  async verdict(hostId: string, id: string, detail: string) {
    await this.db
      .update(log)
      .set({ detail })
      .where(
        and(
          eq(log.hostId, hostId),
          eq(log.id, id),
          eq(log.kind, "repair"),
          eq(log.outcome, "completed"),
        ),
      );
  }

  async summary(hostId: string, now = Date.now()) {
    const start = new Date(now - 7 * 86400000);
    const [r] = await this.db
      .select({
        opened: sql<number>`count(*) filter(where ${log.kind}='issue' and ${log.at}>=${start.toISOString()}::timestamptz)`,
        open: sql<number>`count(*) filter(where ${log.kind}='issue' and ${log.endedAt} is null)`,
        cleared: sql<number>`count(*) filter(where ${log.kind}='recovery')`,
        repairs: sql<number>`count(*) filter(where ${log.kind} in ('repair','note'))`,
        failed: sql<number>`count(*) filter(where ${log.kind}='repair' and ${log.outcome} in ('failed','blocked'))`,
      })
      .from(log)
      .where(
        and(
          eq(log.hostId, hostId),
          or(gte(log.at, start), and(eq(log.kind, "issue"), isNull(log.endedAt))),
        ),
      );
    return `Last 7 days · ${r?.opened} new · ${r?.cleared} recovered · ${r?.open} still open · ${r?.repairs} repair records · ${r?.failed} failed or blocked`;
  }

  /** Match by exact server, target and issue code. Private notes stay with the owner. */
  async similar(hostId: string, target: string, code: string, owner = false) {
    const rows = await this.db
      .select({ id: log.id, at: log.at, ended: log.endedAt })
      .from(log)
      .where(
        and(
          eq(log.hostId, hostId),
          eq(log.target, target),
          eq(log.kind, "issue"),
          eq(log.code, code),
          isNotNull(log.endedAt),
        ),
      )
      .orderBy(desc(log.at))
      .limit(4);
    return Promise.all(
      rows.map(async (issue) => {
        const repairs = await this.db
          .select({ summary: log.summary, outcome: log.outcome, at: log.at, detail: log.detail })
          .from(log)
          .where(
            and(
              eq(log.hostId, hostId),
              eq(log.issueId, issue.id),
              owner ? inArray(log.kind, ["repair", "note"]) : eq(log.kind, "repair"),
            ),
          )
          .orderBy(desc(log.at))
          .limit(5);
        return { opened: issue.at.toISOString(), cleared: issue.ended?.toISOString(), repairs };
      }),
    );
  }

  async notice(hostId: string, summary: string) {
    await this.db.insert(log).values({ hostId, target: "server", kind: "notice", summary });
  }
  async blocked(hostId: string, target: string, summary: string, issueId?: string) {
    await this.db
      .insert(log)
      .values({ hostId, target, kind: "repair", summary, outcome: "blocked", issueId });
  }
  async note(hostId: string, summary: string, target: string, outcome: string, issueId?: string) {
    const issue = issueId ? await this.issue(hostId, issueId) : null;
    if (issue && issue.target !== target)
      throw new HttpError(400, "The issue belongs to a different item.");
    const id = randomUUID();
    await this.db.insert(log).values({
      id,
      hostId,
      kind: "note",
      target,
      summary,
      outcome,
      issueId: issue?.id ?? null,
      detail: issue
        ? `Issue · ${issue.summary} · First flagged ${issue.at.slice(0, 16).replace("T", " ")} UTC`
        : null,
    });
    return { id };
  }

  async page(hostId: string, query: Query, pageSize = 30): Promise<ServerJournalPage> {
    const filters = [
      eq(log.hostId, hostId),
      query.issueId
        ? or(and(eq(log.id, query.issueId), eq(log.kind, "issue")), eq(log.issueId, query.issueId))
        : undefined,
    ];
    if (query.filter === "repairs") filters.push(inArray(log.kind, ["repair", "note"]));
    if (query.filter === "issues")
      filters.push(inArray(log.kind, ["issue", "escalation", "recovery"]));
    if (query.filter === "open" || query.filter === "cleared")
      filters.push(
        eq(log.kind, "issue"),
        query.filter === "open" ? isNull(log.endedAt) : isNotNull(log.endedAt),
      );
    if (query.month) {
      const start = new Date(`${query.month}-01T00:00:00.000Z`);
      const end = new Date(start);
      end.setUTCMonth(end.getUTCMonth() + 1);
      filters.push(gte(log.at, start), lt(log.at, end));
    }
    if (query.q)
      filters.push(
        sql`strpos(lower(concat_ws(' ',${log.target},${log.summary},${log.detail},${log.outcome})),lower(${query.q}::text)) > 0`,
      );
    if (query.before) {
      const [at, id] = query.before.split("_");
      filters.push(sql`(${log.at},${log.id}) < (${at}::timestamptz,${id}::uuid)`);
    }
    const rows = await this.db
      .select()
      .from(log)
      .where(and(...filters))
      .orderBy(desc(log.at), desc(log.id))
      .limit(pageSize + 1);
    const entries = rows.slice(0, pageSize).map(entry);
    const last = entries.at(-1);
    return { entries, next: rows.length > pageSize && last ? `${last.at}_${last.id}` : null };
  }

  async *document(hostId: string, name: string, query: Query) {
    yield `Shipmate · ${name} · Server history (UTC)\n${query.month ?? "All months"} · ${query.filter}\n\n`;
    if (query.issueId) yield `Issue ${query.issueId}\n\n`;
    let before: string | undefined;
    do {
      const { entries, next } = await this.page(hostId, { ...query, before }, 250);
      for (const entry of entries) {
        const status =
          entry.kind === "issue"
            ? entry.endedAt
              ? "cleared"
              : "open"
            : (entry.outcome ?? (entry.kind === "repair" ? "unconfirmed" : ""));
        yield [entry.at, entry.kind, entry.target, status].filter(Boolean).join(" · ") +
          "\n" +
          entry.summary +
          "\n" +
          (entry.detail ? `${entry.detail}\n` : "") +
          (entry.endedAt
            ? `${entry.kind === "issue" ? "Cleared" : "Result"} · ${entry.endedAt}\n`
            : "") +
          `Record ${entry.id}${entry.issueId ? ` · Issue ${entry.issueId}` : ""}\n\n`;
      }
      before = next ?? undefined;
    } while (before);
  }
}

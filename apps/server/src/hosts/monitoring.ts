import {
  type Capacity,
  type Monitoring,
  type MonitorPolicy,
  monitorDefaults,
  runbook,
  type Sensor,
  type SensorBatch,
  type ServerWorkload,
} from "@shipmate/core";
import type { SettingsService } from "../services/settings.js";
import { diagnose } from "./doctor.js";
import type { ServerJournal } from "./journal.js";
import { incidentKey, type Reading } from "./monitor.js";
import type { Report } from "./policy.js";

const DAY = 86400000;
const stamp = (at: number) => Math.floor(at / DAY);
type Sample = { at: number; free: number; total: number };
type Pending = {
  id: string;
  target: string;
  action: string;
  since: number;
  hits: number;
  endpoint: boolean;
  lastCheck: number;
  image?: string | undefined;
  identity?: string;
};
type State = {
  points: Record<string, Sample[]>;
  sensorSince?: number;
  lastWeekly?: number;
  images?: [string, string][];
  pending?: Pending[];
  smartFields?: [string, string[]][];
};
export function forecast(
  name: string,
  freeGiB: number,
  totalGiB: number,
  points: Sample[],
  now: number,
): Capacity {
  const history = points.filter(
    (s) => s.total === totalGiB && now - s.at <= 30 * DAY && now > s.at,
  );
  const oldest = history[0];
  const dailyGiB =
    oldest && history.length >= 2 && now - oldest.at >= DAY
      ? ((oldest.free - freeGiB) * DAY) / (now - oldest.at)
      : null;
  return {
    name,
    totalGiB,
    freeGiB,
    dailyGiB,
    days: dailyGiB !== null && dailyGiB > 0 ? Math.ceil(freeGiB / dailyGiB) : null,
    samples: history.length + 1,
  };
}
export const paused = (p: MonitorPolicy | undefined, at = Date.now()) => !!p && p.quietUntil > at;
export const suppressed = (p: MonitorPolicy | undefined, at = Date.now()) =>
  paused(p, at) ? (p?.quietWarningsOnly ? "warnings" : "all") : "none";

export function monitoredFindings(
  report: Report,
  before: Report | undefined,
  policy: MonitorPolicy,
  sensors: SensorBatch | undefined,
  expected: boolean,
  volumes: Capacity[],
  incomplete: string[] = [],
  observed: ServerWorkload[] = [],
) {
  report.cpuLimit = policy.cpu;
  report.memoryLimit = policy.memory;
  const findings = diagnose(report, before, policy, observed);
  const known = new Set<string>();
  // An SSH observation can resolve its own alerts without ever becoming
  // a connector action target. Unknown or missing evidence cannot clear one.
  for (const row of observed) {
    if (["unknown", "present", "missing"].includes(row.state)) continue;
    if (row.state === "running") known.add(JSON.stringify([row.name, "failed"]));
    if (row.health === "healthy") known.add(JSON.stringify([row.name, "unhealthy"]));
  }
  const check = (
    code: string,
    target: string,
    bad: boolean,
    title: string,
    evidence: string,
    critical = false,
  ) => {
    known.add(JSON.stringify([target, code]));
    if (bad)
      findings.push({
        code,
        target,
        severity: critical ? "critical" : "warning",
        title,
        evidence,
        advice: runbook(code, report.platform).inspect,
      });
  };
  if (expected)
    check(
      "collector",
      "server",
      !sensors || sensors.unavailable.length > 0 || incomplete.length > 0,
      "Monitoring data incomplete",
      sensors
        ? `Unavailable or incomplete checks · ${[...sensors.unavailable, ...incomplete].join(", ")}`
        : "No recent sample from the optional companion.",
    );
  for (const c of sensors?.checks ?? []) {
    const name = c.name;
    switch (c.kind) {
      case "endpoint":
        check(
          "endpoint",
          name,
          !c.ok,
          "Application check failed",
          `${c.status ? `HTTP ${c.status}` : "No response"} · ${c.ms} ms`,
        );
        break;
      case "smart":
        if (c.passed !== undefined || c.pending !== undefined || c.uncorrectable !== undefined)
          check(
            "smart",
            name,
            c.passed === false || !!c.pending || !!c.uncorrectable,
            "Review disk health",
            "SMART " +
              (c.passed === undefined ? "unknown" : c.passed ? "passed" : "failed") +
              " · Pending sectors " +
              (c.pending ?? "unknown") +
              " · Offline uncorrectable " +
              (c.uncorrectable ?? "unknown"),
            true,
          );
        break;
      case "backup":
        check(
          "backup",
          name,
          !c.ok || c.ageHours > policy.backupHours,
          "Backup needs attention",
          (c.ok ? "Backup artifact age" : "Missing or failed backup") +
            " · " +
            c.ageHours +
            " hours · " +
            (c.verified ? "Integrity check passed" : "Integrity unconfirmed"),
        );
        break;
      case "ping":
        check(
          "network",
          name,
          c.loss >= policy.loss || c.ms >= policy.latency,
          c.loss === 100 ? "Network peer unreachable" : "Network quality degraded",
          c.loss === 100
            ? "100% packet loss · no latency sample"
            : `${c.loss}% packet loss · ${c.ms} ms`,
        );
        break;
    }
    if ("celsius" in c && c.celsius !== undefined)
      check(
        "temperature",
        name,
        c.celsius >= policy.temperature,
        "Temperature above limit",
        `${c.celsius} °C · threshold ${policy.temperature} °C`,
      );
  }
  for (const v of volumes) {
    const percent = 100 * (1 - v.freeGiB / v.totalGiB);
    check(
      "volume",
      v.name,
      percent >= policy.diskWarning,
      "Volume running low",
      `${percent.toFixed(1)}% used · ${v.freeGiB.toFixed(2)} GiB free`,
      percent >= policy.diskCritical,
    );
    if (v.dailyGiB !== null)
      check(
        "forecast",
        v.name,
        v.days !== null && v.days <= policy.daysLeft,
        "Storage forecast",
        `About ${v.days} days left at ${v.dailyGiB.toFixed(2)} GiB/day.`,
      );
  }
  for (const name of incomplete) known.delete(JSON.stringify([name, "smart"]));
  if (!expected) known.add(JSON.stringify(["server", "collector"]));
  report.seenChecks = known;
  return findings;
}

export class HostMonitor {
  private state: State = { points: {} };
  private batch: { at: number; data: SensorBatch } | undefined;
  private incomplete: string[] = [];
  private since = new Map<string, number>();
  private verifications = new Map<string, Pending>();
  private writes = Promise.resolve();
  private sending = false;
  constructor(
    private id: string,
    private settings: SettingsService,
    private journal: ServerJournal,
  ) {}
  async init() {
    this.state = (await this.settings.getJson<State>(`monitor:${this.id}`)) ?? { points: {} };
    for (const check of this.state.pending ?? [])
      this.verifications.set(check.target, { ...check, hits: 0, lastCheck: 0 });
  }
  private persist() {
    this.state.pending = [...this.verifications.values()];
    const state = structuredClone(this.state);
    const saved = this.writes
      .catch(() => {})
      .then(() => this.settings.setJson(`monitor:${this.id}`, state));
    this.writes = saved;
    return saved;
  }
  async accept(data: SensorBatch, at = Date.now()) {
    let dirty = !this.state.sensorSince;
    this.state.sensorSince = at;
    this.incomplete = [];
    const remembered = new Map(this.state.smartFields);
    for (const c of data.checks) {
      if (c.kind !== "smart") continue;
      const fields = (["passed", "pending", "uncorrectable"] as const).filter(
        (k) => c[k] !== undefined,
      );
      const prior = remembered.get(c.name) ?? [];
      if (!fields.length || prior.some((k) => !fields.some((f) => f === k))) {
        this.incomplete.push(c.name);
      }
      if (fields.some((f) => !prior.includes(f))) {
        remembered.delete(c.name);
        remembered.set(c.name, [...new Set([...prior, ...fields])]);
        dirty = true;
      }
    }
    this.state.smartFields = [...remembered].slice(-96);
    this.batch = { at, data };
    for (const c of data.checks) {
      if (c.kind !== "volume") continue;
      const key = `v:${c.name}`;
      const older = this.state.points[key] ?? [];
      const prev = older.at(-1);
      if (prev && prev.total === c.totalGiB && at - prev.at < 6 * 3600000) continue;
      this.state.points[key] = [
        ...older.filter((p) => p.total === c.totalGiB && at - p.at <= 30 * DAY),
        { at, free: c.freeGiB, total: c.totalGiB },
      ].slice(-121);
      dirty = true;
    }
    if (dirty) {
      const keys = Object.keys(this.state.points).sort(
        (a, b) => (this.state.points[b]?.at(-1)?.at ?? 0) - (this.state.points[a]?.at(-1)?.at ?? 0),
      );
      for (const key of keys.slice(96)) delete this.state.points[key];
      await this.persist();
    }
  }
  async retire() {
    this.batch = undefined;
    delete this.state.sensorSince;
    delete this.state.smartFields;
    this.state.points = {};
    await this.persist();
  }
  view(policy = monitorDefaults, previous?: MonitorPolicy, now = Date.now()): Monitoring {
    const batch = this.batch;
    const sensors = batch && now - batch.at < 180000 ? batch.data : undefined;
    const volumes: Capacity[] = [];
    for (const c of sensors?.checks ?? [])
      if (c.kind === "volume")
        volumes.push(
          forecast(
            c.name,
            c.freeGiB,
            c.totalGiB,
            this.state.points[`v:${c.name}`] ?? [],
            batch?.at ?? now,
          ),
        );
    return {
      policy,
      previous,
      received: batch?.at ?? this.state.sensorSince,
      sensors,
      incomplete: sensors ? this.incomplete : [],
      volumes,
      lastWeekly: this.state.lastWeekly,
      pending: [...this.verifications.values()].map(({ target, action, since }) => ({
        target,
        action,
        since,
      })),
    };
  }
  reset() {
    this.since.clear();
  }
  read(
    report: Report,
    previous: Reading | undefined,
    policy = monitorDefaults,
    at = Date.now(),
    observed: ServerWorkload[] = [],
  ): Reading {
    const { sensors, volumes } = this.view(policy, undefined, at);
    const raw = monitoredFindings(
      report,
      previous?.report,
      policy,
      sensors,
      !!this.state.sensorSince,
      volumes,
      this.incomplete,
      observed,
    );
    const next = new Map<string, number>();
    const continuing =
      previous &&
      report.policy === previous.report.policy &&
      report.version === previous.report.version &&
      (report.uptimeSeconds ?? Infinity) >= (previous.report.uptimeSeconds ?? 0) &&
      at - previous.at < 45000;
    const findings = raw.filter((f) => {
      if (
        f.severity !== "warning" ||
        !policy.holdSeconds ||
        ![
          "cpu",
          "disk",
          "memory",
          "volume",
          "forecast",
          "temperature",
          "network",
          "backup",
          "endpoint",
        ].includes(f.code)
      )
        return true;
      const key = incidentKey(f),
        start = continuing ? (this.since.get(key) ?? at) : at;
      next.set(key, start);
      if (at - start >= policy.holdSeconds * 1000) return true;
      report.waitingChecks ??= new Set();
      report.waitingChecks.add(key);
      return false;
    });
    this.since = next;
    return { at, report, findings };
  }
  async track(report: Report) {
    const images: [string, string][] = report.targets.flatMap((t) =>
      t.image ? [[t.name, t.image] as [string, string]] : [],
    );
    const prev = new Map(this.state.images);
    const next = new Map(prev);
    const changes: string[] = [];
    for (const [name, image] of images) {
      const old = prev.get(name);
      if (old === image) continue;
      if (old) changes.push(`${name} · ${old} → ${image}`);
      next.delete(name);
      next.set(name, image);
    }
    if (!changes.length && prev.size === next.size) return;
    this.state.images = [...next].slice(-200);
    if (changes.length)
      await this.journal.notice(this.id, `Reported image changes\n${changes.join("\n")}`);
    await this.persist();
  }
  async verify(id: string, target: string, action: string, now = Date.now(), image?: string) {
    if (!["launch", "update", "start", "restart", "redeploy", "stop", "shutdown"].includes(action))
      return;
    const endpoint =
      !!this.batch &&
      (this.batch.data.checks.some((c) => c.kind === "endpoint" && c.name === target) ||
        this.batch.data.unavailable.includes(target));
    const previous = this.verifications.get(target);
    this.verifications.set(target, {
      id,
      target,
      action,
      since: now,
      hits: 0,
      endpoint,
      lastCheck: 0,
      image,
    });
    await this.persist();
    return previous
      ? this.journal.verdict(
          this.id,
          previous.id,
          "Unconfirmed. Another action followed before verification.",
        )
      : undefined;
  }
  async verifyReading(reading?: Reading, now = Date.now()) {
    for (const v of [...this.verifications.values()]) {
      const work = reading?.report.targets.find((t) => t.name === v.target);
      const stopped = ["stop", "shutdown"].includes(v.action);
      const probe =
        this.batch && this.batch.at > v.since && now - this.batch.at < 180000
          ? this.batch.data.checks.find(
              (c): c is Extract<Sensor, { kind: "endpoint" }> =>
                c.kind === "endpoint" && c.name === v.target,
            )
          : undefined;
      const running = work?.state.toLowerCase() === "running";
      const healthy = work?.health?.toLowerCase() === "healthy";
      if (probe || this.batch?.data.unavailable.includes(v.target)) v.endpoint = true;
      if (work && v.identity !== work.identity) {
        v.hits = 0;
        v.identity = work.identity;
      }
      const match = stopped
        ? ["stopped", "exited", "shutdown"].includes(work?.state.toLowerCase() ?? "")
        : running &&
          (!v.image || work?.image === v.image) &&
          (!work?.health || work.health.toLowerCase() === "none" || healthy) &&
          (!v.endpoint || probe?.ok) &&
          !reading?.findings.some((f) => f.target === v.target && f.severity !== "info");
      if (reading && reading.at > v.since) {
        if (!match) v.hits = 0;
        else if (reading.at - v.lastCheck >= 5000) {
          if (reading.at - v.lastCheck >= 45000) v.hits = 0;
          v.hits++;
          v.lastCheck = reading.at;
        }
      }
      const expired = now - v.since >= 300000;
      if (v.hits < 2 && !expired) continue;
      const verdict =
        v.hits < 2 || now - v.since > 300000
          ? "Unconfirmed after five minutes. Check the workload before retrying."
          : stopped
            ? "Verified stopped on two reports."
            : v.endpoint
              ? "Verified running on two reports with a successful post-change endpoint check."
              : healthy
                ? "Verified running and healthy on two reports."
                : "Running on two reports. Application health unconfirmed.";
      this.verifications.delete(v.target);
      await this.journal.verdict(this.id, v.id, verdict);
      await this.persist();
    }
  }
  async summary(now = Date.now()) {
    const { volumes, sensors, incomplete } = this.view(monitorDefaults, undefined, now);
    const rates = volumes.flatMap((v) => (v.dailyGiB === null ? [] : [v.dailyGiB]));
    const trend = rates.length
      ? `Fastest volume growth · ${Math.max(0, ...rates).toFixed(2)} GiB/day`
      : "Storage trend unavailable";
    const sensorStatus = sensors
      ? `${sensors.checks.length} readings · ${sensors.unavailable.length + (incomplete?.length ?? 0)} unavailable or partial`
      : this.state.sensorSince
        ? "No fresh collector data"
        : "Optional collector off";
    return `${await this.journal.summary(this.id, now)}\n${trend} · ${sensorStatus}`;
  }
  async weekly(send: (text: string) => Promise<boolean>, now = Date.now()) {
    if (
      this.sending ||
      new Date(now).getUTCDay() !== 1 ||
      new Date(now).getUTCHours() < 8 ||
      (this.state.lastWeekly && stamp(this.state.lastWeekly) === stamp(now))
    )
      return;
    this.sending = true;
    try {
      const report = await this.summary(now);
      this.state.lastWeekly = now;
      await this.persist();
      if (!(await send(report)))
        await this.journal.notice(this.id, "Weekly Discord report delivery unconfirmed.");
    } finally {
      this.sending = false;
    }
  }
}

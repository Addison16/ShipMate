import type { MaintenancePolicy, ServerFinding } from "@shipmate/core";
import type { Report } from "./policy.js";

export const noMaintenance = (): MaintenancePolicy => ({
  monitor: false,
  investigate: false,
  restartTargets: [],
});
export interface Reading {
  report: Report;
  at: number;
  findings: ServerFinding[];
}
export const offlineFinding: ServerFinding = {
  code: "offline",
  target: "server",
  title: "Connector offline",
  evidence: "No recent report from this connector.",
  severity: "warning",
  advice: "Check the connector process, network and server before taking any action.",
};

type Work = Report["targets"][number];
export function restartable(t: Work) {
  return (
    t.state === "exited" &&
    t.oomKilled === false &&
    !!t.finishedAt &&
    t.exitCode !== undefined &&
    t.exitCode > 0 &&
    t.exitCode < 128
  );
}
export function allowedByConnector(r: Report, target: string) {
  return !!(
    r.changes &&
    r.backups &&
    !r.native &&
    (r.platform === "docker" || r.platform === "unraid") &&
    r.autoRestart?.includes(target)
  );
}

interface Incident {
  since: number;
  count: number;
  attempted: boolean;
  identity: string;
  finishedAt: string | undefined;
  exitCode: number | undefined;
}

/** Fail closed after a missed heartbeat, an operator action or a change of host or workload. */
export class FailureTracker {
  private failures = new Map<string, Incident>();
  private last: Reading | undefined;

  clear() {
    this.failures.clear();
    this.last = undefined;
  }

  sample(current: Reading, permitted: Set<string>) {
    const before = this.last;
    this.last = current;
    const { at, report } = current;
    const previous = before?.report;
    if (
      !before ||
      !previous ||
      at - before.at >= 45_000 ||
      at < before.at ||
      report.policy !== previous.policy ||
      report.version !== previous.version ||
      (report.uptimeSeconds ?? 0) < (previous.uptimeSeconds ?? 0)
    ) {
      this.failures.clear();
      return [];
    }
    const candidates: Work[] = [];
    const stillDown = new Map<string, Incident>();
    for (const t of report.targets) {
      if (!permitted.has(t.name) || !allowedByConnector(report, t.name) || !restartable(t))
        continue;
      const prior = previous.targets.find((x) => x.name === t.name && x.identity === t.identity);
      if (!prior) continue;
      let incident = this.failures.get(t.name);
      if (prior.state === "running") {
        incident = {
          since: at,
          count: 0,
          attempted: false,
          identity: t.identity,
          finishedAt: t.finishedAt,
          exitCode: t.exitCode,
        };
      }
      if (
        !incident ||
        incident.identity !== t.identity ||
        incident.finishedAt !== t.finishedAt ||
        incident.exitCode !== t.exitCode
      )
        continue;
      stillDown.set(t.name, incident);
      if (++incident.count >= 3 && at - incident.since >= 20000 && !incident.attempted) {
        incident.attempted = true;
        candidates.push(t);
      }
    }
    this.failures = stillDown;
    return candidates;
  }
}

export const incidentKey = (finding: ServerFinding) =>
  JSON.stringify([finding.target, finding.code]);
/** Notify on an opening or escalation. Hold issues across disconnect/missing data. */
export class IncidentTracker {
  private open = new Map<string, ServerFinding>();
  constructor(seed: ServerFinding[] = []) {
    for (const finding of seed) this.open.set(incidentKey(finding), finding);
  }
  sample(findings: ServerFinding[], report?: Report) {
    const raised: ServerFinding[] = [];
    const resolved: ServerFinding[] = [];
    const active = new Map<string, ServerFinding>();
    for (const item of findings) {
      if (item.severity === "info") continue;
      active.set(incidentKey(item), item);
      const prior = this.open.get(incidentKey(item));
      if (!prior || (prior.severity === "warning" && item.severity === "critical"))
        raised.push(item);
    }
    for (const [id, item] of this.open) {
      if (active.has(id)) continue;
      if (report?.waitingChecks?.has(id)) {
        active.set(id, item);
        continue;
      }
      if (
        [
          "endpoint",
          "smart",
          "volume",
          "forecast",
          "temperature",
          "network",
          "backup",
          "collector",
        ].includes(item.code)
      ) {
        if (report?.seenChecks?.has(id)) resolved.push(item);
        else active.set(id, item);
        continue;
      }
      const current = report?.targets.find((t) => t.name === item.target);
      if (!current && report?.seenChecks?.has(id) && ["failed", "unhealthy"].includes(item.code)) {
        resolved.push(item);
        continue;
      }
      const unknown =
        !report ||
        (item.target !== "server" && !current) ||
        (item.code === "array" && !report.array) ||
        (item.code === "disk" && report.diskUsedPercent === undefined) ||
        (item.code === "memory" && (report.availableMiB === undefined || !report.totalMiB)) ||
        (item.code === "cpu" && report.cpuPercent === undefined) ||
        (item.code === "load" && (report.load === undefined || !report.cpuCount)) ||
        (item.code === "oom" && current?.oomKilled === undefined) ||
        (item.code === "exit" && current?.state === "exited" && current.exitCode === undefined) ||
        (item.code === "crash_loop" && current?.restarts === undefined) ||
        (item.code === "unhealthy" && !current?.health);
      if (unknown) active.set(id, item);
      else resolved.push(item);
    }
    this.open = active;
    return { raised, resolved };
  }
}

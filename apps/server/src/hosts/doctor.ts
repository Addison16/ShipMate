import {
  type MonitorPolicy,
  monitorDefaults,
  type ServerFinding,
  type ServerWorkload,
} from "@shipmate/core";
import type { Report } from "./policy.js";

// Only these categories may cross the connector boundary. A log match is a lead,
// never authority to run a command or proof that the problem is still present.
export const LOG_SYMPTOMS = [
  "disk_full",
  "read_only",
  "permission_denied",
  "port_in_use",
  "connection_refused",
  "dns_failure",
  "memory_error",
  "auth_failed",
  "certificate_expired",
] as const;

const hints: Record<(typeof LOG_SYMPTOMS)[number], [string, string]> = {
  disk_full: [
    "Possible storage or quota limit",
    "Check the app's own volume, free inodes and quota. It may use a different filesystem from the monitored path.",
  ],
  read_only: [
    "Possible read-only filesystem",
    "Check whether the mount is intentionally read-only. Review host I/O errors before allowing any writes.",
  ],
  permission_denied: [
    "Possible access problem",
    "Compare the app's documented user and group IDs with ownership of the specific path. Keep unrelated permissions intact.",
  ],
  port_in_use: [
    "Possible port conflict",
    "Compare the app's listen port with the published mappings and other listeners before choosing a different port.",
  ],
  connection_refused: [
    "Connection refused",
    "Check the configured destination and port, then verify that the dependent service is listening and healthy.",
  ],
  dns_failure: [
    "Possible name resolution failure",
    "Check the configured service name, DNS settings and whether both services share the expected network.",
  ],
  memory_error: [
    "Possible memory allocation failure",
    "Compare app memory limits with host headroom and check for a recorded out-of-memory kill.",
  ],
  auth_failed: [
    "Authentication failure",
    "Check the affected account and whether a secret recently changed. Review credentials locally.",
  ],
  certificate_expired: [
    "Possible certificate expiry",
    "Check the host clock and the certificate expiry date on the affected service. Keep TLS verification enabled.",
  ],
};

const rank = { critical: 0, warning: 1, info: 2 };

function memoryPressure(r: Report, policy: MonitorPolicy) {
  const available = r.availableMiB;
  const total = r.totalMiB;
  if (available === undefined || !total) return 0;
  if (available <= Math.min(total * 0.03, 1024)) return 2;
  return available <=
    (policy.memory === 0 ? Math.min(total * 0.1, 4096) : (total * (100 - policy.memory)) / 100)
    ? 1
    : 0;
}

function hostFindings(
  r: Report,
  previous: Report | undefined,
  policy: MonitorPolicy,
): ServerFinding[] {
  const findings: ServerFinding[] = [];
  const a = r.array;
  if (a && (a.disabled || a.invalid || a.missing || a.state !== "STARTED")) {
    const fault =
      a.disabled ||
      a.invalid ||
      a.missing ||
      [
        "DISABLE_DISK",
        "INVALID_EXPANSION",
        "PARITY_NOT_BIGGEST",
        "TOO_MANY_MISSING_DISKS",
        "NEW_DISK_TOO_SMALL",
      ].includes(a.state);
    findings.push({
      target: "server",
      code: "array",
      severity: fault ? "critical" : "info",
      title: fault ? "Check the Unraid array" : "Array is not in its normal started state",
      evidence: `State ${a.state}. ${a.disabled} disabled, ${a.missing} missing, ${a.invalid} invalid.`,
      advice:
        "Check the Main tab and any maintenance in progress. Capture diagnostics before rebooting or changing disk assignments.",
    });
  }

  const disk = r.diskUsedPercent;
  if (disk !== undefined && disk >= policy.diskWarning) {
    findings.push({
      target: "server",
      code: "disk",
      severity: disk >= policy.diskCritical ? "critical" : "warning",
      title: "Low free space",
      evidence: `The monitored filesystem is ${disk}% full.`,
      advice:
        "Check which filesystem is being measured and review growing logs, backups and app data before starting an update.",
    });
  }

  // A percentage alone overstates pressure on large hosts. Require two readings
  // below both limits so a single transient dip does not page the owner.
  const pressure = previous
    ? Math.min(memoryPressure(r, policy), memoryPressure(previous, policy))
    : 0;
  if (previous && pressure) {
    findings.push({
      target: "server",
      code: "memory",
      severity: pressure === 2 ? "critical" : "warning",
      title: "Memory stayed low across two reports",
      evidence: `Available memory was ${previous.availableMiB} MiB and is now ${r.availableMiB} MiB of ${r.totalMiB} MiB.`,
      advice:
        "Review the largest memory consumers and workload limits. Check for memory kills before scheduling more work.",
    });
  }

  if ((r.cpuPercent ?? 0) >= policy.cpu && (previous?.cpuPercent ?? 0) >= policy.cpu) {
    findings.push({
      target: "server",
      code: "cpu",
      severity: "warning",
      title: "Sustained CPU usage",
      evidence: `CPU usage reached ${previous?.cpuPercent}% and ${r.cpuPercent}% in consecutive reports.`,
      advice:
        "Check the busiest processes and scheduled work. Verify whether a transcode, scan or model job accounts for the load.",
    });
  } else if (
    r.cpuCount &&
    r.cpuCount === previous?.cpuCount &&
    (r.load ?? 0) >= r.cpuCount * 2 &&
    (previous.load ?? 0) >= r.cpuCount * 2
  ) {
    // Linux load includes tasks waiting on I/O. It cannot establish CPU utilization.
    findings.push({
      target: "server",
      code: "load",
      severity: "warning",
      title: "Sustained high system load",
      evidence: `One-minute load averages were ${previous.load} and ${r.load} on ${r.cpuCount} logical CPUs.`,
      advice:
        "Compare CPU usage and storage wait time. Review scheduled jobs, slow disks and active workloads.",
    });
  }
  return findings;
}

function workloadFindings(work: ServerWorkload, previous?: ServerWorkload) {
  const findings: ServerFinding[] = [];
  const target = work.name;
  const state = work.state.toLowerCase();
  const restarts =
    previous?.restarts !== undefined && work.restarts !== undefined
      ? work.restarts - previous.restarts
      : 0;
  if (work.oomKilled) {
    findings.push({
      target,
      code: "oom",
      severity: state === "running" ? "warning" : "critical",
      title: "Out-of-memory kill recorded",
      evidence: "Docker reported an out-of-memory kill for this container.",
      advice:
        "Compare the container memory limit with host availability and recent demand. Check host memory events before trying another start.",
    });
  } else if (["dead", "failed", "crashed", "error"].includes(state)) {
    findings.push({
      target,
      code: "failed",
      severity: "critical",
      title: "Workload failure",
      evidence: `The platform reports the workload as ${state}.`,
      advice:
        "Review the native task history and dependency status. Check for an interrupted update or unavailable storage.",
    });
  } else if (state === "exited" && work.exitCode !== undefined && work.exitCode !== 0) {
    findings.push({
      target,
      code: "exit",
      severity: "warning",
      title: "Nonzero exit status",
      evidence: `The container exited with code ${work.exitCode}.`,
      advice:
        "Check whether someone stopped the container. Compare its last local errors with the application's documented exit codes.",
    });
  }

  if (state === "running" && work.health?.toLowerCase() === "unhealthy") {
    findings.push({
      target,
      code: "unhealthy",
      severity: "warning",
      title: "Health check failed",
      evidence: "The process is running but the configured health check reports unhealthy.",
      advice:
        "Review the last probe result locally. Verify the check's path, port and startup grace period, then test the service itself.",
    });
  }

  if (
    restarts >= 2 ||
    (restarts > 0 && state === "restarting" && previous?.state.toLowerCase() === "restarting")
  ) {
    findings.push({
      target,
      code: "crash_loop",
      severity: "critical",
      title: "Possible restart loop",
      evidence: `The restart count rose from ${previous?.restarts} to ${work.restarts} between reports.`,
      advice:
        "Review the restart policy, dependency readiness and the first startup error. Repeated manual restarts can hide the cause.",
    });
  } else if (state === "restarting") {
    findings.push({
      target,
      code: "restarting",
      severity: previous?.state.toLowerCase() === "restarting" ? "warning" : "info",
      title: "Restart in progress",
      evidence: "The workload is currently restarting.",
      advice: "Check the next report for a stable running state before taking action.",
    });
  } else if (restarts > 0) {
    findings.push({
      target,
      code: "restarts",
      severity: "info",
      title: "Restart observed",
      evidence: `The restart count rose from ${previous?.restarts} to ${work.restarts} between reports.`,
      advice: "Confirm the service recovered and look for another increase on the next report.",
    });
  }

  if (work.symptoms?.length) {
    for (const key of LOG_SYMPTOMS) {
      if (!work.symptoms.includes(key) || (key === "memory_error" && work.oomKilled)) continue;
      const [title, advice] = hints[key];
      findings.push({
        target,
        code: `log_${key}`,
        severity: "info",
        title,
        evidence:
          "Matched a pattern in the last 10 minutes of local logs. The issue may have cleared.",
        advice,
      });
    }
  }
  return findings;
}

/** Compare consecutive observations from one connector. Never carry history over a
 * host reboot, policy or version change, or a replacement with the same name. */
export function diagnose(
  report: Report,
  previous?: Report,
  policy = monitorDefaults,
  observed: ServerWorkload[] = [],
): ServerFinding[] {
  const prior =
    previous &&
    previous.platform === report.platform &&
    previous.version === report.version &&
    previous.policy === report.policy &&
    !(
      previous.uptimeSeconds !== undefined &&
      report.uptimeSeconds !== undefined &&
      report.uptimeSeconds < previous.uptimeSeconds
    )
      ? previous
      : undefined;
  const findings = hostFindings(report, prior, policy);
  const last = new Map(prior?.targets.map((t) => [t.name, t]));
  for (const target of report.targets) {
    const before = last.get(target.name);
    findings.push(
      ...workloadFindings(target, before?.identity === target.identity ? before : undefined),
    );
  }
  for (const row of observed) findings.push(...workloadFindings(row));
  return findings.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** Keep alert choices and outgoing text tied to known Server Doctor signals.
 * The optional severity strings describe when the connector raises each level. */
export const DISCORD_ISSUES = [
  {
    code: "disk",
    label: "Low disk space",
    warning: "Disk warning threshold",
    critical: "Disk critical threshold",
  },
  {
    code: "memory",
    label: "Memory pressure",
    warning: "Low available memory",
    critical: "Very low available memory",
  },
  { code: "cpu", label: "High CPU usage", warning: "CPU threshold on two reports" },
  { code: "load", label: "High system load", warning: "Twice the CPU count on two reports" },
  { code: "array", label: "Unraid array fault", critical: "Array or disk fault" },
  { code: "failed", label: "Workload failure", critical: "Failed, dead or crashed" },
  { code: "unhealthy", label: "Failed health check", warning: "Running but unhealthy" },
  {
    code: "oom",
    label: "Out of memory",
    warning: "Workload still running",
    critical: "Workload down",
  },
  { code: "exit", label: "Unexpected exit", warning: "Nonzero exit code" },
  {
    code: "crash_loop",
    label: "Possible restart loop",
    critical: "Rapidly increasing restart count",
  },
  {
    code: "restarting",
    label: "Repeated restarts",
    warning: "Still restarting on the next report",
  },
  { code: "endpoint", label: "App unavailable", warning: "Unexpected HTTP response" },
  { code: "smart", label: "SMART fault", critical: "Disk health or sector warning" },
  { code: "temperature", label: "High temperature", warning: "Temperature threshold" },
  {
    code: "volume",
    label: "Volume capacity",
    warning: "Warning threshold",
    critical: "Critical threshold",
  },
  { code: "forecast", label: "Storage forecast", warning: "Low estimated time remaining" },
  { code: "backup", label: "Backup check", warning: "Overdue or failed" },
  { code: "network", label: "Network quality", warning: "Latency or packet loss" },
  {
    code: "collector",
    label: "Check data unavailable",
    warning: "Stale or incomplete sensor report",
  },
] as const;

export type DiscordIssue = (typeof DISCORD_ISSUES)[number];
export type DiscordLevel = "warning" | "critical" | "cleared";
export type DiscordEvent = "offline" | "online" | `${DiscordIssue["code"]}.${DiscordLevel}`;
export type DiscordPreferences =
  | { mode: "critical" | "all" | "only" }
  | { mode: "custom"; events: DiscordEvent[] };

export const DISCORD_EVENTS: readonly DiscordEvent[] = [
  "offline",
  "online",
  ...DISCORD_ISSUES.flatMap(({ code, ...levels }): DiscordEvent[] => [
    ...("warning" in levels ? [`${code}.warning` as const] : []),
    ...("critical" in levels ? [`${code}.critical` as const] : []),
    `${code}.cleared`,
  ]),
];

/** An existing preset keeps the same opt-ins until its owner saves a checklist. */
export function discordEvents(
  prefs: DiscordPreferences = { mode: "critical" },
): readonly DiscordEvent[] {
  if (prefs.mode === "custom") return prefs.events;
  if (prefs.mode === "all") return DISCORD_EVENTS;
  const events: DiscordEvent[] = ["offline"];
  if (prefs.mode === "critical") events.push("online");
  for (const issue of DISCORD_ISSUES) {
    if (!("critical" in issue)) continue;
    events.push(`${issue.code}.critical`);
    if (prefs.mode === "critical") events.push(`${issue.code}.cleared`);
  }
  return events;
}

export function followsIssue(events: ReadonlySet<DiscordEvent>, code: DiscordIssue["code"]) {
  return events.has(`${code}.warning`) || events.has(`${code}.critical`);
}

import { z } from "zod";
import type { HostPlatform } from "./hosts.js";

const pct = z.number().min(1).max(100);
export const MonitorPolicySchema = z
  .object({
    diskWarning: pct,
    diskCritical: pct,
    cpu: pct,
    memory: z.number().min(0).max(100),
    temperature: z.number().min(1).max(150),
    latency: z.number().min(1).max(60000),
    loss: pct,
    daysLeft: z.number().int().min(1).max(365),
    backupHours: z.number().min(1).max(87600),
    holdSeconds: z.number().int().min(0).max(3600),
    remindMinutes: z.number().int().min(0).max(10080),
    watts: z.number().min(0).max(1000000),
    rate: z.number().min(0).max(100),
    weekly: z.boolean(),
    quietUntil: z.number().int().nonnegative(),
    quietWarningsOnly: z.boolean(),
  })
  .strict()
  .refine((p) => p.diskWarning < p.diskCritical, "Disk warning must be below critical.");
export type MonitorPolicy = z.infer<typeof MonitorPolicySchema>;
export const monitorDefaults: MonitorPolicy = {
  diskWarning: 85,
  diskCritical: 95,
  cpu: 95,
  memory: 0,
  temperature: 55,
  latency: 150,
  loss: 10,
  daysLeft: 14,
  backupHours: 36,
  holdSeconds: 0,
  remindMinutes: 0,
  watts: 0,
  rate: 0,
  weekly: false,
  quietUntil: 0,
  quietWarningsOnly: false,
};
const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/);
const number = z.number().min(0).max(1e12);
const temp = z.number().min(-100).max(300);
const check = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("endpoint"),
      name,
      ok: z.boolean(),
      ms: number,
      status: z.number().int().min(0).max(599),
    })
    .strict(),
  z
    .object({
      kind: z.literal("smart"),
      name,
      passed: z.boolean().optional(),
      pending: number.optional(),
      uncorrectable: number.optional(),
      celsius: temp.optional(),
    })
    .strict(),
  z
    .object({ kind: z.literal("volume"), name, totalGiB: number.positive(), freeGiB: number })
    .strict(),
  z
    .object({
      kind: z.literal("backup"),
      name,
      ageHours: number,
      ok: z.boolean(),
      verified: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal("network"), name, rxMbps: number, txMbps: number }).strict(),
  z
    .object({ kind: z.literal("ping"), name, ms: number, loss: z.number().min(0).max(100) })
    .strict(),
  z.object({ kind: z.literal("power"), name, watts: number }).strict(),
  z.object({ kind: z.literal("temperature"), name, celsius: temp }).strict(),
]);
export type Sensor = z.infer<typeof check>;
export const SensorBatch = z
  .object({ checks: z.array(check).max(96), unavailable: z.array(name).max(96) })
  .strict()
  .refine(
    (b) =>
      b.checks.length + b.unavailable.length > 0 && b.checks.length + b.unavailable.length <= 96,
    "Provide 1–96 checks.",
  )
  .refine(
    (b) => b.checks.every((c) => c.kind !== "endpoint" || !c.ok || c.status >= 200),
    "A missing response cannot pass.",
  )
  .refine(
    (b) =>
      new Set([...b.checks.map((c) => c.name), ...b.unavailable]).size ===
      b.checks.length + b.unavailable.length,
    "Use a unique label for every check.",
  )
  .refine(
    (b) => b.checks.every((c) => c.kind !== "volume" || c.freeGiB <= c.totalGiB),
    "Check volume capacity.",
  );
export type SensorBatch = z.infer<typeof SensorBatch>;
export interface Capacity {
  name: string;
  freeGiB: number;
  totalGiB: number;
  days: number | null;
  dailyGiB: number | null;
  samples: number;
}
export interface Monitoring {
  policy: MonitorPolicy;
  previous?: MonitorPolicy | undefined;
  received?: number | undefined;
  sensors?: SensorBatch | undefined;
  incomplete?: string[] | undefined;
  volumes: Capacity[];
  lastWeekly?: number | undefined;
  pending: { target: string; action: string; since: number }[];
}
export const guides = {
  smartctl: [
    "smartctl manual",
    "https://manpages.debian.org/trixie/smartmontools/smartctl.8.en.html",
  ],
  disk: [
    "Unraid disk health",
    "https://docs.unraid.net/unraid-os/system-administration/monitor-performance/smart-reports-and-disk-health/",
  ],
  app: ["Docker health checks", "https://docs.docker.com/reference/dockerfile/#healthcheck"],
  inspect: ["Docker inspect", "https://docs.docker.com/reference/cli/docker/container/inspect/"],
  logs: ["Docker logs", "https://docs.docker.com/reference/cli/docker/container/logs/"],
  backups: [
    "Docker volume backups",
    "https://docs.docker.com/engine/storage/volumes/#back-up-restore-or-migrate-data-volumes",
  ],
  stats: ["Linux network counters", "https://docs.kernel.org/networking/statistics.html"],
  thermal: ["Linux temperature sensors", "https://docs.kernel.org/hwmon/sysfs-interface.html"],
  ups: ["Network UPS Tools", "https://networkupstools.org/docs/man/upsc.html"],
  discord: ["Discord webhooks", "https://docs.discord.com/developers/resources/webhook"],
  heartbeat: ["External uptime checks", "https://healthchecks.io/docs/"],
  truenas: ["TrueNAS documentation", "https://www.truenas.com/docs/"],
  proxmox: ["Proxmox VE documentation", "https://pve.proxmox.com/pve-docs/"],
  shipmate: [
    "Shipmate monitoring guide",
    "https://github.com/Addison16/ShipMate/blob/main/docs/server-monitoring.md",
  ],
} as const;
export function runbook(code: string, platform: HostPlatform) {
  const platformDoc =
    platform === "proxmox"
      ? guides.proxmox
      : platform === "truenas"
        ? guides.truenas
        : platform === "unraid"
          ? guides.disk
          : guides.inspect;
  const steps: Record<string, [string, string, keyof typeof guides]> = {
    disk: [
      "Identify the measured filesystem. Compare free space with writes, snapshots and backup growth.",
      "Look for fresh usage below the warning level. Never delete data to test.",
      "shipmate",
    ],
    volume: [
      "Check mount identity, capacity, pool allocation and recent growth. Reconfirm mounted storage before moving data.",
      "Confirm free space on the same mount. Forecasts are estimates.",
      "shipmate",
    ],
    forecast: [
      "Compare several samples and recent large writes. Confirm any capacity or retention plan with the owner.",
      "Recalculate after more samples. Never automatically prune storage.",
      "shipmate",
    ],
    smart: [
      "Compare the disk label locally with the correct device. Check SMART health, pending and offline uncorrectable sectors. Confirm backups before maintenance.",
      "Read a fresh SMART report. A sleeping disk or missing attribute is unknown.",
      "smartctl",
    ],
    temperature: [
      "Identify the sensor and check its published operating range, load and cooling.",
      "Verify a fresh reading below the owner's threshold.",
      "thermal",
    ],
    array: [
      "Check array state and disk assignments in Main. Preserve diagnostics and verify backups before changes.",
      "Confirm normal array state and no missing, invalid or disabled disks.",
      "disk",
    ],
    backup: [
      "Review the last successful job and integrity check. Check destination capacity and retention.",
      "Restore a sample in isolation before describing a backup as recoverable.",
      "backups",
    ],
    endpoint: [
      "Compare HTTP status and duration with the expected code. Check the listener, proxy and DNS separately.",
      "Test the same endpoint after the change. A running process alone is insufficient.",
      "app",
    ],
    network: [
      "Check loss and latency to the chosen peer. Compare with gateway reachability. ICMP can be filtered.",
      "Require a fresh successful test. Do not infer an internet outage from one peer.",
      "stats",
    ],
    offline: [
      "Check power, connector process, network and certificate on the host. No changes while offline.",
      "Wait for a fresh authenticated report from that pairing.",
      "shipmate",
    ],
    collector: [
      "Check the companion schedule and local check results. Keep credentials and file paths local.",
      "Confirm a new sample without unavailable checks.",
      "shipmate",
    ],
    unhealthy: [
      "Compare the Docker health command with its documented exit codes. Check dependencies, startup delay and classified log symptoms.",
      "Wait for a healthy result and test the user-facing endpoint separately.",
      "app",
    ],
    exit: [
      "Confirm whether the workload should be running. Compare the exit code, stop history, memory and dependency failures.",
      "Confirm a stable running state, no further exits and a successful application check.",
      "inspect",
    ],
    failed: [
      "Identify the failed service or guest. Compare its task history and dependencies with the first failure time.",
      "Check the platform state and application response after a permitted repair.",
      "logs",
    ],
    oom: [
      "Check container limits, host memory headroom and simultaneous jobs. Avoid starting another copy under pressure.",
      "Look for stable available memory and no new kills during comparable load.",
      "inspect",
    ],
    crash_loop: [
      "Compare restart counts and recent image changes. Stop proposing restarts until configuration, mounts and dependencies are understood.",
      "Confirm a stable identity and restart count across multiple fresh checks.",
      "logs",
    ],
    restarting: [
      "Check the restart policy and classified log symptoms. Preserve the original failure evidence.",
      "Wait for a stable state, an unchanged restart count and any configured health check.",
      "inspect",
    ],
    memory: [
      "Compare available memory over consecutive reports and check for out-of-memory events.",
      "Confirm headroom under normal load and no new kills.",
      "inspect",
    ],
    cpu: [
      "Compare sustained usage, scheduled jobs and transcodes. Do not infer CPU pressure from load alone.",
      "Verify CPU on consecutive fresh readings.",
      "inspect",
    ],
    load: [
      "Compare runnable work with I/O waits and CPU count.",
      "Recheck load and storage wait under normal demand.",
      "inspect",
    ],
  };
  const [inspect, verify, guide] = steps[code] ?? [
    "Compare workload state, exit status, restart count, health and classified log symptoms. Check recent updates and dependencies.",
    "Verify the intended state on two fresh reports, health checks and an application request where configured.",
    "logs",
  ];
  return {
    inspect,
    verify,
    links: [...new Set([guides[guide], platformDoc, guides.shipmate])].map(([label, url]) => ({
      label,
      url,
    })),
  };
}
export function powerEstimate(watts: number, rate: number) {
  const kwh = (watts * 24 * 30) / 1000;
  return { kwh, cost: kwh * rate };
}

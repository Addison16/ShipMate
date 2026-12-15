import type { DiscordPreferences } from "./discord-alerts.js";

/** Host credentials and agent grants never belong in crew.yaml or exported agents. */
export const HOST_PLATFORMS = ["unraid", "docker", "proxmox", "truenas"] as const;
export type HostPlatform = (typeof HOST_PLATFORMS)[number];
export type HostAccess = "off" | "inspect" | "manage";
export interface HostDto {
  id: string;
  name: string;
  platform: HostPlatform;
  access: HostAccess;
  maintenance: MaintenancePolicy;
  protectedTargets: string[];
  native: boolean;
  autoRestart: string[];
  backups: boolean;
  logAnalysis: boolean;
  version: string | null;
  online: boolean;
  lastSeen: string | null;
  targets: string[];
  images: string[];
  diagnostics: boolean;
  changes: boolean;
}

export interface ServerFinding {
  code: string;
  severity: "critical" | "warning" | "info";
  /** "server" denotes host-level observations. */
  target: string;
  title: string;
  evidence: string;
  advice: string;
}

export interface MaintenancePolicy {
  monitor: boolean;
  investigate: boolean;
  restartTargets: string[];
}

export interface ServerSample {
  at: number;
  cpu?: number | undefined;
  gpu?: number | undefined;
  memory?: number | undefined;
  disk?: number | undefined;
}

export interface ServerWorkload {
  /** Saved SSH observation, outside the connector's action and log permissions. */
  sshOnly?: boolean;
  logs?: boolean | undefined;
  name: string;
  state: string;
  health?: string | undefined;
  restarts?: number | undefined;
  exitCode?: number | undefined;
  oomKilled?: boolean | undefined;
  symptoms?: string[] | undefined;
  image?: string | undefined;
  ports?: number[] | undefined;
  managed?: boolean | undefined;
  rollback?: "start" | "stop" | "update" | undefined;
}

export interface SshDiscovery {
  containers: string[];
  watched: string[];
  binding: string;
  configured: number;
  canManage: boolean;
  logs: boolean;
}

export interface SshWorkloadSelection {
  binding: string;
  mode: "monitor" | "manage";
  names: string[];
}

export interface ServerDetail extends Omit<HostDto, "targets" | "access" | "maintenance"> {
  monitoring?: import("./monitoring.js").Monitoring;
  native: boolean;
  backups: boolean;
  logAnalysis: boolean;
  autoRestart: string[];
  protectedTargets: string[];
  notes: string;
  agents: Array<{
    slug: string;
    name: string;
    access: HostAccess;
    policy: MaintenancePolicy;
    hostChecks?: boolean;
    hostTerminal?: boolean;
  }>;
  ssh?: {
    enabled: boolean;
    publicKey: string;
    address?: string;
    hostMode?: "checks" | "terminal";
    scripts?: boolean;
    proxyManager?: { origin: string; container: string; expires: string };
  };
  connectorSha?: string | undefined;
  configurationCheck?: string | undefined;
  discord?: DiscordPreferences | undefined;
  cpuCount?: number | undefined;
  cpuPercent?: number | undefined;
  gpuCount?: number | undefined;
  gpuPercent?: number | undefined;
  samples?: ServerSample[] | undefined;
  nativeRestart?: boolean | undefined;
  load?: number | undefined;
  uptimeSeconds?: number | undefined;
  availableMiB?: number | undefined;
  totalMiB?: number | undefined;
  diskUsedPercent?: number | undefined;
  array?: { state: string; disabled: number; missing: number; invalid: number } | undefined;
  targets: ServerWorkload[];
  findings: (ServerFinding & { issueId?: string | undefined })[];
  history: Array<{
    at: string;
    kind: "alert" | "recovery" | "action" | "blocked";
    summary: string;
  }>;
}

export type ServerHistoryFilter = "all" | "open" | "cleared" | "repairs" | "issues";
export interface ServerJournalEntry {
  id: string;
  kind: "issue" | "escalation" | "recovery" | "repair" | "note" | "notice" | "legacy";
  at: string;
  endedAt: string | null;
  target: string | null;
  severity: "warning" | "critical" | null;
  summary: string;
  detail: string | null;
  outcome: string | null;
  issueId: string | null;
}
export interface ServerJournalPage {
  /** The original issue stays available even on later pages of a timeline. */
  issue?: ServerJournalEntry;
  entries: ServerJournalEntry[];
  next: string | null;
}

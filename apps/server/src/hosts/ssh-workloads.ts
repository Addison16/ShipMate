import { createHash } from "node:crypto";
import type { ServerWorkload, SshDiscovery, SshWorkloadSelection } from "@shipmate/core";
import type { SecretVault } from "@shipmate/providers";
import type { z } from "zod";
import { HttpError } from "../auth.js";
import { inventory } from "./host-ssh.js";
import type { Report } from "./policy.js";
import { Discovery, type SshConnection, sshRequest } from "./ssh.js";

export type DashboardOwner = { userId: string; session: string };
type Source = { id: string; revision: string; watched?: string[] };

export function discovery(
  owner: DashboardOwner,
  host: Source,
  report: Report,
  data: z.infer<typeof Discovery>,
): SshDiscovery {
  const known = new Set(report.targets.map((t) => t.name));
  const watched = (host.watched ?? []).filter((n) => !known.has(n));
  const info = data.workloads;
  const options = {
    watched,
    configured: info?.configured ?? report.targets.filter((t) => !t.managed).length,
    canManage: !!info?.canManage && report.changes && report.sshHostMode === "terminal",
    logs: info?.logs ?? false,
  };
  // Bind the owner's view to this pairing, login, policy and exact set of options.
  // Never hand the browser the raw policy digest or a reusable SSH credential.
  const candidates = [...new Set(data.containers.filter((n) => !known.has(n)))].sort();
  const binding = createHash("sha256")
    .update(
      JSON.stringify([
        owner.userId,
        owner.session,
        host.id,
        host.revision,
        report.version,
        report.policy,
        options,
        candidates,
      ]),
    )
    .digest("hex");
  return { ...options, containers: [...new Set(data.containers)], binding };
}

export const changed = () =>
  new HttpError(409, "The server or container list changed. Find containers over SSH again.");

export function checkSelection(
  view: SshDiscovery,
  selection: SshWorkloadSelection,
  report: Report,
) {
  const { names, mode } = selection;
  if (selection.binding !== view.binding) throw changed();
  if (mode === "manage" && (!view.canManage || !names.length))
    throw new HttpError(409, "This connector cannot add managed workloads over SSH.");
  const allowed = new Set(view.containers);
  if (mode === "monitor") for (const n of view.watched) allowed.add(n);
  for (const t of report.targets) allowed.delete(t.name);
  if (names.some((n) => !allowed.has(n))) throw changed();
  const total =
    view.configured + new Set(mode === "monitor" ? names : [...view.watched, ...names]).size;
  if (total > 80) throw new HttpError(409, "Choose fewer workloads. The combined limit is 80.");
}

// Keep read-only samples separate from the connector report used for authorizing
// actions, logs, file settings and automatic recovery. Never cache unselected rows.
export class SshObservations {
  #samples = new Map<string, { policy: string; at: number; rows: ServerWorkload[] }>();
  #running = new Set<string>();
  constructor(private readonly vault: SecretVault) {}
  forget(id: string) {
    this.#samples.delete(id);
  }
  read(host: Source, report: Report): ServerWorkload[] {
    if (!host.watched?.length || report.native) return [];
    const sample = this.#samples.get(host.id);
    const rows =
      sample?.policy === report.policy && Date.now() - sample.at < 60000 ? sample.rows : [];
    const known = new Set(report.targets.map((t) => t.name));
    return host.watched
      .filter((n) => !known.has(n))
      .map(
        (name) =>
          rows.find((row) => row.name === name) ?? { name, state: "unknown", sshOnly: true },
      );
  }
  async sample(
    connection: SshConnection,
    report: Report,
    names: string[],
    active: () => Promise<boolean>,
  ) {
    if (!names.length) return [];
    const policy = report.policy;
    if (!report.sshHostMode) {
      const result = Discovery.parse(
        await sshRequest(this.vault, connection, { kind: "discover", policy }, active),
      );
      const found = new Set(result.containers);
      return names.map((name) => ({
        name,
        sshOnly: true,
        state: found.has(name) ? "present" : "missing",
      }));
    }
    const result = inventory.parse(
      await sshRequest(this.vault, connection, { kind: "inventory", policy }, active),
    );
    const items = new Map(result.items.map((row) => [row[0], row]));
    return names.map((name) => {
      const row = items.get(name);
      return {
        name,
        sshOnly: true,
        state: row?.[1] ?? (result.truncated ? "unknown" : "missing"),
        health: row?.[2] ?? undefined,
      };
    });
  }
  record(id: string, policy: string, rows: ServerWorkload[]) {
    this.#samples.set(id, { policy, rows, at: Date.now() });
  }
  async refresh(
    host: Source,
    connection: SshConnection,
    report: Report,
    active: () => Promise<boolean>,
  ) {
    const { id, watched } = host;
    const last = this.#samples.get(id);
    if (
      !watched?.length ||
      report.native ||
      this.#running.has(id) ||
      (last?.policy === report.policy && Date.now() - last.at < 30000)
    )
      return;
    this.#running.add(id);
    try {
      const rows = await this.sample(connection, report, watched, active).catch(() => []);
      if (await active()) this.record(id, report.policy, rows);
    } finally {
      this.#running.delete(id);
    }
  }
}

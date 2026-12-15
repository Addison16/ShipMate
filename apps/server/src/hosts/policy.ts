import { HOST_PLATFORMS } from "@shipmate/core";
import { z } from "zod";
import type { WebService } from "../services/web.js";
import { LOG_SYMPTOMS } from "./doctor.js";
import { Field, Value } from "./ssh.js";

export const Platform = z.enum(HOST_PLATFORMS);
export const HostName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
export const Target = z
  .string()
  .regex(/^(?:(?:vm|ct):[1-9]\d{2,8}|[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62})$/);
// Docker Hub only. Require an explicit tagged image or a digest from the local allowlist.
const Image = z
  .string()
  .max(200)
  .regex(
    /^(?!localhost\/)[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9._-]*)?(?::(?!latest$)[\w][\w.-]{0,127}|@sha256:[0-9a-f]{64})$/,
  );
export const Maintenance = z
  .object({
    monitor: z.boolean(),
    investigate: z.boolean(),
    restartTargets: z.array(Target).max(20),
  })
  .strict();
const Port = z.number().int().min(1).max(65535);
const Workload = z
  .object({
    name: Target,
    logs: z.boolean().optional(),
    identity: z.string().regex(/^[a-f0-9]{64}$/),
    state: z.string().regex(/^[A-Za-z_-]{1,32}$/),
    health: z
      .string()
      .regex(/^[A-Za-z_-]{1,32}$/)
      .optional(),
    restarts: z.number().int().nonnegative().optional(),
    exitCode: z.number().int().optional(),
    oomKilled: z.boolean().optional(),
    symptoms: z.array(z.enum(LOG_SYMPTOMS)).max(LOG_SYMPTOMS.length).optional(),
    image: z
      .string()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,199}$/)
      .optional(),
    // Numeric OCI version hint for read-only release comparison, never for authorization.
    imageVersion: z
      .string()
      .regex(/^[0-9]{1,6}(\.[0-9]{1,6}){1,2}$/)
      .optional(),
    ports: z.array(Port).max(32).optional(),
    managed: z.boolean().optional(),
    rollback: z.enum(["start", "stop", "update"]).optional(),
    recoveryId: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    finishedAt: z
      .string()
      .regex(/^[0-9TZ:.-]{10,40}$/)
      .optional(),
    // From the installed Proxmox CLI help, never a free-form command.
    commands: z
      .array(z.enum(["start", "shutdown"]))
      .max(2)
      .optional(),
  })
  .strict();
export const Report = z
  .object({
    platform: Platform,
    version: z.string().regex(/^\d{1,3}\.\d{1,3}(?:\.\d{1,6}){0,3}$/),
    policy: z.string().regex(/^[a-f0-9]{64}$/),
    targets: z.array(Workload).max(100),
    images: z.array(Image).max(50),
    diagnostics: z.boolean(),
    sshHostMode: z.enum(["checks", "terminal"]).optional(),
    sshScripts: z.literal(true).optional(),
    changes: z.boolean(),
    native: z.boolean().optional(),
    nativeRestart: z.boolean().optional(),
    backups: z.boolean().optional(),
    autoRestart: z.array(Target).max(20).optional(),
    logAnalysis: z.boolean().optional(),
    usedPorts: z.array(Port).max(2048).optional(),
    gpuCount: z.number().int().min(1).max(256).optional(),
    gpuPercent: z.number().min(0).max(100).optional(),
    cpuCount: z.number().int().positive().optional(),
    cpuPercent: z.number().min(0).max(100).optional(),
    load: z.number().nonnegative().optional(),
    uptimeSeconds: z.number().nonnegative().optional(),
    availableMiB: z.number().nonnegative().optional(),
    totalMiB: z.number().positive().optional(),
    diskUsedPercent: z.number().min(0).max(100).optional(),
    array: z
      .object({
        state: z.string().regex(/^[A-Z_]{1,32}$/),
        disabled: z.number().int().nonnegative(),
        missing: z.number().int().nonnegative(),
        invalid: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Report = z.infer<typeof Report> & {
  /** Derived only inside the server, outside the connector wire schema. */
  seenChecks?: Set<string>;
  waitingChecks?: Set<string>;
  cpuLimit?: number;
  memoryLimit?: number;
};
export const Poll = z
  .object({
    report: Report,
    logResult: z
      .object({ id: z.string().uuid(), ok: z.boolean(), text: z.string().max(12000) })
      .strict()
      .optional(),
    result: z.object({ id: z.string().uuid(), ok: z.boolean() }).strict().optional(),
  })
  .strict();

const Base = z.object({ host: HostName, target: Target });
export const Change = z.union([
  Base.extend({
    action: z.literal("configure"),
    file: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/),
    field: Field,
    value: Value,
  }).strict(),
  Base.extend({
    action: z.enum(["start", "stop", "restart", "shutdown", "redeploy", "diagnostics", "rollback"]),
  }).strict(),
  Base.extend({
    action: z.literal("update"),
    image: Image,
  }).strict(),
  Base.extend({
    action: z.literal("launch"),
    image: Image,
    hostPort: z.number().int().min(1024).max(65535).optional(),
    containerPort: z.number().int().min(1).max(65535).optional(),
  }).strict(),
]);
export type Change = z.infer<typeof Change>;

export function validateChange(r: Report, c: Change) {
  if (!r.changes) throw new Error("Host connector is in read-only mode.");
  const target = r.targets.find((t) => t.name === c.target);
  if (r.native && (r.platform !== "unraid" || (c.action === "restart" && !r.nativeRestart)))
    throw new Error("This Unraid API does not report native restart support.");
  const port = c.action === "launch" ? c.hostPort : undefined;
  const docker = r.platform === "unraid" || r.platform === "docker";
  if (
    !r.native &&
    c.action === "diagnostics" &&
    r.platform === "unraid" &&
    r.diagnostics &&
    c.target === "server"
  ) {
    return {
      identity: "server",
      impact:
        "Save an Unraid diagnostics archive locally under /boot/logs. Check flash space. No archive is uploaded.",
    };
  }
  if (
    !r.native &&
    c.action === "launch" &&
    (!port || (!r.usedPorts?.includes(port) && !r.targets.some((t) => t.ports?.includes(port)))) &&
    docker &&
    r.images.includes(c.image) &&
    r.targets.length < 100 &&
    !target &&
    /^sm-[a-z0-9][a-z0-9-]{0,47}$/.test(c.target) &&
    !!c.hostPort === !!c.containerPort
  ) {
    return {
      identity: "new",
      impact:
        "Pull if missing and start a standalone container with network access. No host mounts or automatic restart. 1 CPU, 512 MiB, 256 PIDs, capabilities dropped. " +
        (c.hostPort ? `Publish TCP on 127.0.0.1:${c.hostPort} only.` : "No published ports."),
    };
  }
  if (target && docker && !r.native && c.action === "configure") {
    if (!["exited", "created", "stopped"].includes(target.state))
      throw new Error("Stop this container with separate approval before changing a setting.");
    return {
      identity: target.identity,
      state: target.state,
      impact:
        "Edit one selected JSON setting over SSH. A private backup stays on the host. Starting the container needs separate approval.",
    };
  }
  if (target && docker && !r.native && r.backups) {
    if (c.action === "rollback" && target.rollback && target.recoveryId) {
      const rollback = target.rollback;
      if (rollback === "update" && !target.managed)
        throw new Error("Only a Shipmate launch can restore an earlier image.");
      return {
        identity: target.identity,
        state: target.state,
        recoveryId: target.recoveryId,
        rollback,
        impact:
          (rollback === "update"
            ? "Restore the previous retained container. Service will be interrupted."
            : `Undo the last lifecycle change by requesting ${rollback}.`) +
          " The connector saves configuration locally. No volumes or app data are restored.",
      };
    }
    if (
      c.action === "update" &&
      target.managed &&
      target.state === "running" &&
      target.image &&
      r.images.includes(c.image) &&
      r.images.includes(target.image) &&
      target.image !== c.image &&
      target.image.split(/[:@]/)[0] === c.image.split(/[:@]/)[0] &&
      c.target.startsWith("sm-")
    ) {
      return {
        identity: target.identity,
        state: target.state,
        impact:
          "Replace " +
          target.image +
          " with " +
          c.image +
          ". Service will be interrupted. The connector saves private configuration, keeps the old container and tries to restore it if startup fails. The new container starts without the original files. No app data is backed up.",
      };
    }
  }
  if (
    target &&
    ((docker && ["start", "stop", "restart"].includes(c.action)) ||
      (r.platform === "truenas" && ["start", "stop", "redeploy"].includes(c.action)) ||
      (r.platform === "proxmox" &&
        /^(vm|ct):/.test(c.target) &&
        (c.action === "start" || c.action === "shutdown") &&
        target.commands?.includes(c.action)))
  ) {
    return {
      identity: target.identity,
      state: target.state,
      impact:
        (c.action === "start"
          ? "Start the selected workload with its existing configuration."
          : "Service will be interrupted. Check for active users and unsaved work.") +
        (r.backups
          ? " A private configuration snapshot, which can include secrets, will be saved on the host."
          : ""),
    };
  }
  throw new Error(
    "Unsupported action or target. Check server_status and the host's local allowlist.",
  );
}

type Source = { url: string; match: RegExp };
const unraid = "https://docs.unraid.net/unraid-os";
const docker = "https://docs.docker.com";
function sources(r: Report, c: Change): Source[] {
  const [major, minor] = r.version.split(".");
  const exact = r.version.replaceAll(".", "\\.");
  const undo =
    c.action === "rollback" ? r.targets.find((t) => t.name === c.target)?.rollback : undefined;
  const swap = c.action === "update" || undo === "update";
  const verb = c.action === "launch" ? "run" : (undo ?? c.action);
  const verbs = swap ? ["stop", "start"] : [verb];
  const refs = [...verbs];
  if (r.backups && c.action !== "launch" && c.action !== "diagnostics") refs.push("inspect");
  if (swap) refs.push("rename");
  if (c.action === "update") refs.push("create");
  const cli = refs.map((v) => ({
    url: `${docker}/reference/cli/docker/container/${v}/`,
    match:
      v === "rename"
        ? /docker (container )?rename CONTAINER NEW_NAME/i
        : new RegExp(`docker (container )?${v}\\s+\\[OPTIONS\\]`, "i"),
  }));
  if (c.action === "configure") {
    const mounts = { url: `${docker}/engine/storage/bind-mounts/`, match: /bind mounts?/i };
    if (r.platform === "unraid")
      return [
        {
          url: `${unraid}/release-notes/${r.version}/`,
          match: new RegExp(`Version\\s+${exact}(?![.\\d-])`, "i"),
        },
        {
          url: `${unraid}/using-unraid-to/run-docker-containers/managing-and-customizing-containers/`,
          match: /appdata/i,
        },
        mounts,
      ];
    if (r.platform === "docker")
      return [
        {
          url: `${docker}/engine/release-notes/${major}/`,
          match: new RegExp(`(?:^|\\s)${exact}(?=\\s|$)`),
        },
        mounts,
      ];
  }
  switch (r.platform) {
    case "unraid":
      return [
        {
          url: `${unraid}/release-notes/${r.version}/`,
          match: new RegExp(`Version\\s+${exact}(?![.\\d-])`, "i"),
        },
        c.action === "diagnostics"
          ? {
              url: `${unraid}/troubleshooting/diagnostics/capture-diagnostics-and-logs/`,
              match: /diagnostics\s+command/i,
            }
          : {
              url: `${unraid}/using-unraid-to/run-docker-containers/managing-and-customizing-containers/`,
              match: swap
                ? /docker\s+start\b[\s\S]*?docker\s+stop\b/i
                : new RegExp(`docker\\s+${verb}\\b`, "i"),
            },
        ...(r.native
          ? [
              {
                url: "https://docs.unraid.net/API/how-to-use-the-api/",
                match: /Docker management\s*:\s*List and manage Docker containers/i,
              },
            ]
          : []),
        ...cli.filter((_, i) => swap || verb === "run" || refs[i] === "inspect"),
      ];
    case "docker":
      return [
        {
          url: `${docker}/engine/release-notes/${major}/`,
          match: new RegExp(`(?:^|\\s)${exact}(?=\\s|$)`),
        },
        ...cli,
      ];
    case "proxmox":
      // validateChange also requires the installed qm/pct help for this exact guest command.
      return [
        {
          url: `https://www.proxmox.com/en/downloads/proxmox-virtual-environment/documentation/proxmox-ve-admin-guide-for-${major}-x`,
          match: new RegExp(`Admin Guide for ${major}\\.x`, "i"),
        },
      ];
    case "truenas":
      return [
        {
          url: `https://api.truenas.com/v${major}.${minor}/api_methods_app.${verb}.html`,
          match: new RegExp(`app\\.${verb}\\b`, "i"),
        },
      ];
  }
}

/** The model never supplies a URL. Refuse changes without both version and action evidence. */
export async function officialGuidance(
  web: WebService,
  r: Report,
  c: Change,
  signal?: AbortSignal,
) {
  const evidence = await Promise.all(
    sources(r, c).map(async ({ url, match }) => {
      const page = await web.read(url, 0, undefined, undefined, signal, true);
      const text = `${page.title} ${page.text}`.replace(/\s+/g, " ");
      const at = text.search(match);
      if (at < 0 || (r.platform === "truenas" && !/this method is a job/i.test(text))) {
        throw new Error(
          `Cannot verify documentation for ${r.platform} ${r.version} at ${url}. No change allowed.`,
        );
      }
      return { url: page.url, excerpt: text.slice(Math.max(0, at - 110), at + 320) };
    }),
  );
  if (r.platform === "proxmox")
    evidence.push({
      url: `Installed Proxmox VE ${r.version} CLI`,
      excerpt: `${c.target.startsWith("vm:") ? "qm" : "pct"} help ${c.action} verified locally`,
    });
  return evidence;
}

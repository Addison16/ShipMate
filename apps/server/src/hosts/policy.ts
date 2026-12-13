import { HOST_PLATFORMS } from "@shipmate/core";
import { z } from "zod";
import type { WebService } from "../services/web.js";

export const Platform = z.enum(HOST_PLATFORMS);
export const HostName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const Target = z.string().regex(/^(?:(?:vm|ct):[1-9]\d{2,8}|[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62})$/);
// Docker Hub only. Require an explicit tagged image or a digest from the local allowlist.
const Image = z
  .string()
  .max(200)
  .regex(
    /^(?!localhost\/)[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9._-]*)?(?::(?!latest$)[\w][\w.-]{0,127}|@sha256:[0-9a-f]{64})$/,
  );
const Workload = z
  .object({
    name: Target,
    identity: z.string().regex(/^[a-f0-9]{64}$/),
    state: z.string().regex(/^[A-Za-z_-]{1,32}$/),
    health: z
      .string()
      .regex(/^[A-Za-z_-]{1,32}$/)
      .optional(),
    restarts: z.number().int().nonnegative().optional(),
    exitCode: z.number().int().optional(),
    oomKilled: z.boolean().optional(),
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
    changes: z.boolean(),
    load: z.number().nonnegative(),
    uptimeSeconds: z.number().nonnegative(),
    availableMiB: z.number().nonnegative(),
    totalMiB: z.number().positive(),
    diskUsedPercent: z.number().min(0).max(100),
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
export type Report = z.infer<typeof Report>;
export const Poll = z
  .object({
    report: Report,
    result: z.object({ id: z.string().uuid(), ok: z.boolean() }).strict().optional(),
  })
  .strict();

const Base = z.object({ host: HostName, target: Target });
export const Change = z.union([
  Base.extend({
    action: z.enum(["start", "stop", "restart", "shutdown", "redeploy", "diagnostics"]),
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
  const docker = r.platform === "unraid" || r.platform === "docker";
  if (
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
    c.action === "launch" &&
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
        c.action === "start"
          ? "Start the selected workload with its existing configuration."
          : "Service will be interrupted. Check for active users and unsaved work.",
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
  const verb = c.action === "launch" ? "run" : c.action;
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
              match: new RegExp(`docker\\s+${verb}\\b`, "i"),
            },
        ...(c.action === "launch"
          ? [
              {
                url: `${docker}/reference/cli/docker/container/run/`,
                match: /docker (container )?run\s+\[OPTIONS\]/i,
              },
            ]
          : []),
      ];
    case "docker":
      return [
        {
          url: `${docker}/engine/release-notes/${major}/`,
          match: new RegExp(`(?:^|\\s)${exact}(?=\\s|$)`),
        },
        {
          url: `${docker}/reference/cli/docker/container/${verb}/`,
          match: new RegExp(`docker (container )?${verb}\\s+\\[OPTIONS\\]`, "i"),
        },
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

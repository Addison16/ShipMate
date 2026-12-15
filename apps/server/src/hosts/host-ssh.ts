import { z } from "zod";
import type { WebService } from "../services/web.js";
import { ProxyDomain, ProxyForwardIp } from "./nginx-proxy.js";
import type { Report } from "./policy.js";

const device = z
  .string()
  .regex(/^((sd|vd|xvd)[a-z]+|nvme[0-9]+n[0-9]+)$/)
  .max(32);
const plainText = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[\t\n -~]*$/, "Use plain ASCII, tabs and line feeds.");
const host = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
export const HostSshRequest = z.discriminatedUnion("operation", [
  z.object({ host, operation: z.literal("inventory") }).strict(),
  z
    .object({
      host,
      operation: z.literal("proxy"),
      domain: ProxyDomain,
      destination: ProxyForwardIp.optional(),
    })
    .strict(),
  z
    .object({
      host,
      operation: z.literal("workloads"),
      mode: z.enum(["monitor", "manage"]),
      names: z
        .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/))
        .min(1)
        .max(80)
        .refine((names) => new Set(names).size === names.length)
        .optional(),
      all: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({
      host,
      operation: z.literal("script"),
      script: plainText(16384).refine((s) => !!s.trim()),
      stdin: plainText(2048).optional(),
      topic: z.enum(["system", "docker", "smart"]),
    })
    .strict(),
  z.object({ host, operation: z.literal("disks") }).strict(),
  z.object({ host, operation: z.literal("smart"), device }).strict(),
  z
    .object({
      host,
      operation: z.literal("terminal"),
      command: z
        .string()
        .min(1)
        .max(512)
        .refine(
          (c) => c.trim().length > 0 && !/[^ -~]/.test(c),
          "Use one printable ASCII command.",
        ),
      topic: z.enum(["system", "docker", "smart"]),
    })
    .strict(),
]);

const count = z.number().int().nonnegative().optional();
const disk = z.object({
  device,
  bytes: z.number().int().nonnegative(),
  slot: z
    .string()
    .regex(/^(disk[0-9]+|parity[0-9]*|cache[0-9]*)$/)
    .optional(),
  status: z
    .string()
    .regex(/^[A-Z0-9_]{0,40}$/)
    .optional(),
});
const smart = z.object({
  device,
  available: z.boolean(),
  exitCode: z.number().int().min(0).max(255),
  passed: z.boolean().optional(),
  celsius: z.number().optional(),
  reallocated: count,
  reportedUncorrectable: count,
  commandTimeouts: count,
  pending: count,
  uncorrectable: count,
  crcErrors: count,
  mediaErrors: count,
});

const unraid = "https://docs.unraid.net/unraid-os";
const smartGuide = `${unraid}/system-administration/monitor-performance/smart-reports-and-disk-health/`;
const smartManual = "https://manpages.debian.org/trixie/smartmontools/smartctl.8.en.html";

export const inventory = z.object({
  items: z
    .array(
      z.tuple([
        z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/),
        z.string().regex(/^[a-z_-]{1,32}$/),
        z.enum(["healthy", "unhealthy", "starting"]).nullable(),
      ]),
    )
    .max(1000),
  truncated: z.boolean(),
});
const disks = z.array(disk).max(256);

export function sshOverview(data: unknown, report: Report, watched: string[] = []) {
  const raw = z
    .object({ inventory: inventory.nullable(), disks: disks.nullable(), smart: smart.nullish() })
    .parse(data);
  const flagged = raw.disks?.filter(
    (d) => d.slot && (d.status === "DISK_DSBL" || d.status === "DISK_INVALID"),
  );
  const reading =
    report.platform === "unraid" &&
    flagged?.length === 1 &&
    raw.smart?.device === flagged[0]?.device
      ? raw.smart
      : undefined;
  const reported = new Set([...report.targets.map((t) => t.name), ...watched]);
  const extra = raw.inventory?.items.filter(([name]) => !reported.has(name));
  return {
    outsideReport:
      extra?.slice(0, 100).map(([name, state, health]) => ({ name, state, health })) ??
      "Unavailable",
    inventoryTruncated: !!raw.inventory?.truncated || (extra?.length ?? 0) > 100,
    disks: raw.disks ?? "Unavailable",
    ...(reading ? { smart: reading, guide: smartGuide } : {}),
    note: "Live SSH overview. Unknown health is not a failure. A missing or standby reading is inconclusive. Do not retry standby devices. Use server_ssh workloads to propose monitoring for owner approval.",
  };
}

export function liveObservation(
  input: z.infer<typeof HostSshRequest>,
  data: unknown,
  report: Report,
  watched: string[] = [],
) {
  if (input.operation === "inventory") {
    const { items, truncated } = inventory.parse(data);
    const known = new Set([...report.targets.map((t) => t.name), ...watched]);
    return {
      containers: items.map(([name, state, health]) => ({ name, state, health })),
      truncated,
      outsideReport: items.map(([n]) => n).filter((n) => !known.has(n)),
      scope:
        "Live Docker inspection. For owner approval use server_ssh workloads with mode monitor or manage, then server_apply.",
    };
  }
  if (input.operation === "disks")
    return {
      disks: disks.parse(data),
      scope:
        "Current device names can change. Use smart for the exact device. A missing slot or device is unknown.",
    };
  const reading = smart.parse(data);
  if (input.operation !== "smart" || reading.device !== input.device)
    throw new Error("Unexpected drive reading.");
  return {
    reading,
    guide: report.platform === "unraid" ? smartGuide : smartManual,
    scope:
      "Unknown or standby is not healthy. These readings alone cannot prove drive failure. Never modify or start a disk test automatically.",
  };
}

// The version and guide are fixed by Shipmate. They provide context, never
// proof that an arbitrary shell command is correct or safe.
export async function terminalEvidence(
  web: WebService,
  r: Report,
  topic: "system" | "smart" | "docker",
  signal?: AbortSignal,
) {
  if (r.native || !["unraid", "docker"].includes(r.platform))
    throw new Error("Use a local Docker or Unraid host.");
  const local = r.platform === "unraid";
  const base = "https://docs.docker.com";
  const version = r.version.replaceAll(".", "\\.");
  const guide =
    topic === "smart"
      ? local
        ? smartGuide
        : smartManual
      : local
        ? topic === "docker"
          ? `${unraid}/using-unraid-to/run-docker-containers/managing-and-customizing-containers/`
          : `${unraid}/system-administration/advanced-tools/command-line-interface/`
        : `${base}/reference/cli/docker/`;
  const pages: [string, RegExp][] = [
    [
      local
        ? `${unraid}/release-notes/${r.version}/`
        : `${base}/engine/release-notes/${r.version.split(".")[0]}/`,
      local
        ? new RegExp(`Version\\s+${version}(?![.\\d-])`, "i")
        : new RegExp(`(?:^|\\s)${version}(?=\\s|$)`),
    ],
    [
      guide,
      topic === "smart" ? /smart/i : topic === "system" && local ? /command.line|ssh/i : /docker/i,
    ],
  ];
  return Promise.all(
    pages.map(async ([url, pattern]) => {
      const page = await web.read(url, 0, undefined, undefined, signal, true);
      const text = `${page.title} ${page.text}`.replace(/\s+/g, " ");
      const at = text.search(pattern);
      if (at < 0) throw new Error(`Cannot verify guidance at ${url}. No command sent.`);
      return { url: page.url, excerpt: text.slice(Math.max(0, at - 100), at + 320) };
    }),
  );
}

export function terminalResult(data: unknown) {
  const { exitCode, output } = z
    .object({
      exitCode: z.number().int().min(0).max(255),
      output: z
        .string()
        .max(16004)
        .regex(/^[A-Za-z0-9+/]*={0,2}$/),
    })
    .strict()
    .parse(data);
  const raw = Buffer.from(output, "base64");
  const text = raw
    .subarray(0, 12000)
    .toString("utf8")
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,
      "[private key hidden]",
    )
    .replace(/\p{Cc}/gu, (c) => (c === "\n" || c === "\t" ? c : " "))
    .split("\n")
    .map((line) =>
      /password|passwd|secret|token|authorization|bearer |cookie|api[_-]?key|:\/\/[^/ ]+@|[A-Za-z0-9+/_=-]{48,}/i.test(
        line,
      )
        ? "[sensitive line hidden]"
        : line,
    )
    .join("\n");
  return {
    exitCode,
    output: text,
    truncated: raw.length > 12000,
    outcome:
      exitCode === 0 ? "completed" : exitCode === 124 || exitCode === 137 ? "unknown" : "failed",
    retry: false,
  };
}

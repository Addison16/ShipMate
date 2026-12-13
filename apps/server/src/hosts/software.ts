import type { SoftwarePlan, SoftwareProfile } from "@shipmate/core";
import { z } from "zod";
import { HttpError } from "../auth.js";
import type { WebService } from "../services/web.js";
import type { Report } from "./policy.js";

type Source = SoftwarePlan["sources"][number];
type Profile = SoftwareProfile & {
  guide: string;
  terms: string[];
  github?: string;
  releasePrefix?: "v";
  imagePrefix?: "v";
  volumes: [directory: string, containerPath: string][];
  caution: string;
  verify: string;
};

// Only these first-party repositories and reference URLs can participate. A release
// title or a model response must never be used as a template field, command or URL.
const profiles: Profile[] = [
  {
    id: "podinfo",
    name: "Podinfo",
    repository: "stefanprodan/podinfo",
    port: 9898,
    description: "Stateless demo for testing a launch and an update.",
    template: true,
    releases: true,
    github: "stefanprodan/podinfo",
    guide: "https://github.com/stefanprodan/podinfo",
    terms: ["9898:9898", "stefanprodan/podinfo"],
    volumes: [],
    aliases: ["ghcr.io/stefanprodan/podinfo"],
    caution:
      "Use a disposable instance. Keep the test service and its diagnostic endpoints off the public internet.",
    verify:
      "Open the test endpoint locally and compare its reported version with the selected tag.",
  },
  {
    id: "ollama",
    name: "Ollama",
    repository: "ollama/ollama",
    port: 11434,
    description: "CPU-only model server with a persistent model directory.",
    template: true,
    releases: true,
    github: "ollama/ollama",
    releasePrefix: "v",
    guide: "https://docs.ollama.com/docker",
    terms: ["ollama/ollama", "11434", "/root/.ollama"],
    volumes: [["models", "/root/.ollama"]],
    caution:
      "Keep the model API private. Confirm available RAM and model storage. GPU passthrough needs a separate hardware review.",
    verify: "Check the model list locally and try one small inference before moving any users.",
  },
  {
    id: "jellyfin",
    name: "Jellyfin",
    repository: "jellyfin/jellyfin",
    port: 8096,
    description: "Media server with separate configuration and cache.",
    template: true,
    releases: true,
    github: "jellyfin/jellyfin",
    releasePrefix: "v",
    aliases: ["ghcr.io/jellyfin/jellyfin"],
    guide: "https://jellyfin.org/docs/general/installation/container/",
    terms: ["jellyfin/jellyfin", "8096", "/config", "/cache"],
    volumes: [
      ["config", "/config"],
      ["cache", "/cache"],
    ],
    caution:
      "Add only selected media directories as read-only mounts after reviewing permissions. Hardware acceleration and network discovery require separate setup.",
    verify: "Check login, library access and playback of a test file.",
  },
  {
    id: "uptime-kuma",
    name: "Uptime Kuma",
    repository: "louislam/uptime-kuma",
    port: 3001,
    description: "Uptime monitoring with a persistent database.",
    template: true,
    releases: true,
    github: "louislam/uptime-kuma",
    guide: "https://github.com/louislam/uptime-kuma",
    terms: ["louislam/uptime-kuma", "3001", "/app/data"],
    volumes: [["data", "/app/data"]],
    caution: "Use local storage that supports file locking. Keep the Docker socket unmounted.",
    verify: "Check the administrator sign-in and a test monitor from the container network.",
  },
  {
    id: "open-webui",
    name: "Open WebUI",
    repository: "ghcr.io/open-webui/open-webui",
    port: 8080,
    description: "Chat frontend with persistent users and conversations.",
    template: true,
    releases: true,
    github: "open-webui/open-webui",
    releasePrefix: "v",
    imagePrefix: "v",
    guide: "https://docs.openwebui.com/getting-started/quick-start/",
    terms: ["ghcr.io/open-webui/open-webui", "8080", "/app/backend/data", "WEBUI_SECRET_KEY"],
    volumes: [["data", "/app/backend/data"]],
    caution:
      "Set and preserve a private WEBUI_SECRET_KEY directly on the server. Protect saved templates containing it. Configure the model endpoint separately.",
    verify: "Sign in locally, check chat history and confirm a model can respond.",
  },
  {
    id: "home-assistant",
    name: "Home Assistant",
    repository: "ghcr.io/home-assistant/home-assistant",
    port: 8123,
    description: "Home automation with host networking and hardware requirements.",
    template: false,
    releases: true,
    github: "home-assistant/core",
    aliases: ["homeassistant/home-assistant"],
    guide: "https://www.home-assistant.io/installation/linux/",
    terms: ["ghcr.io/home-assistant/home-assistant", "8123", "/config"],
    volumes: [["config", "/config"]],
    caution:
      "Use the official host-network procedure. Review device access, integrations, time zone and a tested Home Assistant backup before changing it.",
    verify: "Verify the dashboard, integrations and one non-critical automation.",
  },
  {
    id: "immich",
    name: "Immich",
    repository: "ghcr.io/immich-app/immich-server",
    port: 2283,
    description: "Photo library with a database and multiple Compose services.",
    template: false,
    releases: true,
    github: "immich-app/immich",
    releasePrefix: "v",
    imagePrefix: "v",
    guide: "https://docs.immich.app/install/docker-compose/",
    terms: ["Docker Compose", "UPLOAD_LOCATION", "DB_DATA_LOCATION"],
    volumes: [],
    caution:
      "Use the complete version-matched Compose stack. Back up the database and photo library together. Immich does not support downgrades.",
    verify: "Verify every service, album counts, search and a test upload before resuming imports.",
  },
  {
    id: "plex",
    name: "Plex",
    repository: "plexinc/pms-docker",
    port: 32400,
    description: "Media server with a separate claim and networking setup.",
    template: false,
    releases: false,
    guide: "https://github.com/plexinc/pms-docker",
    terms: ["plexinc/pms-docker", "32400", "/config", "/transcode"],
    volumes: [
      ["config", "/config"],
      ["transcode", "/transcode"],
    ],
    caution:
      "Confirm the exact Plex build, release channel and image in the publisher’s downloads. Review network discovery and claim the server privately.",
    verify: "Check sign-in, library access and playback before enabling remote access.",
  },
];

function describeProfile({
  id,
  name,
  repository,
  aliases,
  port,
  description,
  template,
  releases,
}: Profile): SoftwareProfile {
  return {
    id,
    name,
    repository,
    ...(aliases ? { aliases: [...aliases] } : {}),
    port,
    description,
    template,
    releases,
  };
}

export function listSoftware(): SoftwareProfile[] {
  return profiles.map(describeProfile);
}

const numeric = /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5}))?$/;
const Request = z
  .object({
    app: z.string().max(50),
    target: z
      .string()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/)
      .optional(),
    version: z.string().regex(numeric).optional(),
    hostPort: z.number().int().min(1024).max(65535).optional(),
  })
  .strict();

function parseVersion(profile: Profile, version: string) {
  return numeric.test(version) && (profile.id === "jellyfin" || version.split(".").length === 3);
}

function compareVersions(installed: string, selected: string) {
  const current = installed.split(".").map(Number);
  const candidate = selected.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const delta = (candidate[i] ?? 0) - (current[i] ?? 0);
    if (delta !== 0) return delta > 0 ? "newer" : "older";
  }
  return "same";
}

const clean = (text: string) => text.replace(/\s+/g, " ").trim();

async function guide(
  web: WebService,
  label: string,
  url: string,
  terms: string[],
  signal?: AbortSignal,
): Promise<Source> {
  try {
    const page = await web.read(url, 0, undefined, undefined, signal, true);
    const text = clean(`${page.title} ${page.text}`);
    if (terms.every((term) => text.includes(term))) {
      const start = Math.max(0, text.indexOf(terms[0] ?? "") - 30);
      return { label, url, verified: true, excerpt: text.slice(start, start + 185) };
    }
  } catch {
    signal?.throwIfAborted();
  }
  return { label, url, verified: false };
}

async function hostRelease(web: WebService, report: Report, signal?: AbortSignal): Promise<Source> {
  const unraid = report.platform === "unraid";
  const { version } = report;
  const series = version.split(".")[0];
  const url = unraid
    ? `https://docs.unraid.net/unraid-os/release-notes/${version}/`
    : `https://docs.docker.com/engine/release-notes/${series}/`;
  const label = `${unraid ? "Unraid" : "Docker Engine"} ${version}`;
  try {
    const page = await web.read(url, 0, undefined, undefined, signal, true);
    const exact = version.replaceAll(".", "\\.");
    const pattern = new RegExp(
      unraid ? `Version\\s+${exact}(?![.\\d-])` : `(?:^|\\s)${exact}(?=\\s|$)`,
      "i",
    );
    const text = clean(`${page.title} ${page.text}`);
    const at = text.search(pattern);
    if (at >= 0) return { label, url, verified: true, excerpt: text.slice(at, at + 175) };
  } catch {
    signal?.throwIfAborted();
  }
  return { label, url, verified: false };
}

const hazards =
  /breaking( changes?)?|migrat(?:e|ion)|incompatible|downgrade|data loss|deprecat(?:ed|ion)|manual (steps?|action)/i;
type Release = { source: Source; version?: string; risk?: boolean };

async function release(
  web: WebService,
  p: Profile,
  version?: string,
  signal?: AbortSignal,
): Promise<Release> {
  const label = `${p.name} release notes`;
  if (!p.github)
    return {
      source: { label, url: "https://www.plex.tv/media-server-downloads/", verified: false },
    };
  const base = `https://github.com/${p.github}/releases`;
  const prefix = p.releasePrefix ?? "";
  const slug = version ? `tags/${prefix}${version}` : "latest";
  try {
    const page = await web.read(
      `https://api.github.com/repos/${p.github}/releases/${slug}`,
      0,
      undefined,
      undefined,
      signal,
      true,
    );
    const result = z
      .object({
        tag_name: z.string().max(30),
        draft: z.literal(false),
        prerelease: z.literal(false),
        html_url: z.string(),
        body: z.string().trim().min(1),
      })
      .parse(JSON.parse(page.text));
    const tag = result.tag_name;
    const selected = tag.slice(prefix.length);
    const link = `${base}/tag/${tag}`;
    if (
      tag.startsWith(prefix) &&
      parseVersion(p, selected) &&
      (!version || selected === version) &&
      result.html_url === link
    ) {
      const text = clean(result.body);
      const hazard = text.search(hazards);
      return {
        version: selected,
        risk: hazard >= 0,
        source: {
          label,
          url: link,
          verified: true,
          excerpt: text.slice(Math.max(0, hazard - 45), Math.max(0, hazard - 45) + 210),
        },
      };
    }
  } catch {
    signal?.throwIfAborted();
  }
  return { source: { label, url: base, verified: false } };
}

const xml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

/** Local, review-only draft. Never put untrusted release bodies, secrets, model arguments
 * or configurable command strings into Unraid's ExtraParams. */
function unraidTemplate(plan: SoftwarePlan, profile: Profile, image: string) {
  const entries = plan.mounts.map(
    ({ host, container }) =>
      `  <Config Name="${xml(container)}" Target="${xml(container)}" Default="${xml(host)}" Mode="rw" Description="Use an empty, dedicated application directory." Type="Path" Display="always" Required="true" Mask="false">${xml(host)}</Config>`,
  );
  if (profile.id === "open-webui")
    entries.push(
      '  <Config Name="Secret key" Target="WEBUI_SECRET_KEY" Default="" Mode="" Description="Set a long private random key on the host and preserve it." Type="Variable" Display="always" Required="true" Mask="true"/>',
    );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Container version="2">',
    `  <Name>${xml(plan.target)}</Name>`,
    `  <Repository>${xml(image)}</Repository>`,
    "  <Network>bridge</Network>",
    "  <Privileged>false</Privileged>",
    `  <Project>${xml(profile.guide)}</Project>`,
    `  <Overview>${xml(profile.description)} Local test only. Review the port and folders in Advanced View.[br]Checked references[br]${plan.sources.map((s) => xml(`${s.label} · ${s.url}`)).join("[br]")}</Overview>`,
    `  <ExtraParams>--publish=127.0.0.1:${plan.hostPort}:${plan.containerPort}/tcp --security-opt=no-new-privileges</ExtraParams>`,
    ...entries,
    "</Container>",
    "",
  ].join("\n");
}

function installedVersion(profile: Profile, image: string) {
  const normalized = image.replace(/^(?:index\.)?docker\.io\//, "");
  const [repo, tag] = (normalized.split("@")[0] ?? "").split(":");
  if (!repo || ![profile.repository, ...(profile.aliases ?? [])].includes(repo))
    throw new HttpError(400, "Selected app does not match the reported image repository.");
  if (normalized.includes("@")) return;
  const version = tag?.replace(/^v/, "");
  return version && parseVersion(profile, version) ? version : undefined;
}

export async function researchSoftware(
  web: WebService,
  report: Report,
  input: unknown,
  signal?: AbortSignal,
): Promise<SoftwarePlan> {
  const { app, version, hostPort: chosenPort, target: chosenTarget } = Request.parse(input);
  if (report.platform !== "unraid" && report.platform !== "docker")
    throw new HttpError(400, "The app planner supports Docker Engine and Unraid.");
  if (!/^\d{1,3}\.\d{1,3}(?:\.\d{1,6}){0,3}$/.test(report.version))
    throw new HttpError(400, "Unsupported host version.");
  const p = profiles.find((row) => row.id === app);
  if (!p) throw new HttpError(400, "Choose a supported application.");
  if (version && (!p.releases || !parseVersion(p, version)))
    throw new HttpError(400, "Choose a numeric release for this profile.");
  const target = chosenTarget ?? p.id;
  const existing = report.targets.find((row) => row.name === target);
  if (
    !existing &&
    (!/^[a-z][a-z0-9-]{0,47}$/.test(target) ||
      report.targets.some((row) => row.name.toLowerCase() === target))
  )
    throw new HttpError(
      400,
      "Choose a unique name starting with a lowercase letter, up to 48 lowercase letters, numbers or hyphens.",
    );
  const installed = existing?.image ? installedVersion(p, existing.image) : undefined;
  const hostPort =
    chosenPort ?? (existing?.ports?.length === 1 ? existing.ports[0] : undefined) ?? p.port;
  const portStatus = report.targets.some((row) => row !== existing && row.ports?.includes(hostPort))
    ? "conflict"
    : existing?.ports?.includes(hostPort)
      ? "in-use-by-target"
      : report.usedPorts?.includes(hostPort)
        ? "conflict"
        : report.usedPorts
          ? "no-conflict-seen"
          : "not-reported";
  const unraid = report.platform === "unraid";
  const checks = [guide(web, `${p.name} installation`, p.guide, p.terms, signal)];
  if (unraid)
    checks.push(
      guide(
        web,
        "Unraid container settings",
        "https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/managing-and-customizing-containers/",
        ["template", "appdata", "Bridge"],
        signal,
      ),
    );
  if (p.id === "immich")
    checks.push(
      guide(
        web,
        "Immich upgrade guide",
        "https://docs.immich.app/install/upgrading/",
        ["IMMICH_VERSION", "Downgrading"],
        signal,
      ),
    );
  const [host, references, selected] = await Promise.all([
    hostRelease(web, report, signal),
    Promise.all(checks),
    release(web, p, version, signal),
  ]);
  signal?.throwIfAborted();
  const sources = [host, ...references, selected.source];
  const comparison = !existing
    ? "new"
    : installed && selected.version
      ? compareVersions(installed, selected.version)
      : "unknown";
  const image = selected.version
    ? `${p.repository}:${p.imagePrefix ?? ""}${selected.version}`
    : undefined;
  const root = (unraid ? "/mnt/user/appdata/" : "~/appdata/") + target;
  const warnings = [p.caution];
  if (!sources.every((s) => s.verified))
    warnings.push(
      "Some official references could not be verified. Stop before installing or changing the app.",
    );
  if (portStatus === "conflict")
    warnings.push(
      `Host port ${hostPort} appears occupied. Check the service using it before proceeding.`,
    );
  if (portStatus === "not-reported")
    warnings.push(
      "Port inventory is incomplete. Enable the connector’s checkPorts option if available and verify the host port locally.",
    );
  if (existing && !installed)
    warnings.push(
      "The installed build is unknown. Check the running application before comparing releases.",
    );
  if (selected.risk)
    warnings.push(
      "The selected release notes mention a possible migration or compatibility risk. Review the full notes before proceeding.",
    );
  if (comparison === "older")
    warnings.push("This would be a downgrade. Stop and review the vendor’s restore procedure.");
  if (comparison === "newer" && selected.version?.split(".")[0] !== installed?.split(".")[0])
    warnings.push(
      "This crosses a major version boundary. Check every required intermediate release and migration.",
    );
  if (!p.template)
    warnings.push(
      "Manual setup required. A single-container template would be incomplete for this app.",
    );
  const steps = [
    ...(existing
      ? [
          "Verify the actual running version, read all intervening release notes and arrange downtime.",
          "Back up the current template, image digest, application files and any database. Test a restore before changing versions.",
          "Preserve the existing mounts, secrets and network settings. Follow the publisher’s upgrade procedure only after review.",
        ]
      : [
          "Confirm the exact image tag exists for your CPU architecture and verify its publisher and digest.",
          "Check the container name, all host listeners and storage locally. Use fresh dedicated folders and review permissions.",
          p.template
            ? `For testing, bind TCP 127.0.0.1:${hostPort} to container port ${p.port}. Verify firewall rules and Docker isolation before starting.`
            : "Follow the publisher’s complete install guide for the service and any required dependencies.",
        ]),
    p.verify,
  ];
  const plan: SoftwarePlan = {
    profile: describeProfile(p),
    target,
    mode: existing ? "update" : "install",
    ...(existing?.image ? { installedImage: existing.image } : {}),
    ...(installed ? { installedVersion: installed } : {}),
    ...(selected.version ? { version: selected.version } : {}),
    ...(image ? { image } : {}),
    comparison,
    hostPort,
    containerPort: p.port,
    portStatus,
    mounts: existing
      ? []
      : p.volumes.map(([directory, container]) => ({ host: `${root}/${directory}`, container })),
    sources,
    warnings,
    steps,
  };
  if (
    unraid &&
    !existing &&
    p.template &&
    image &&
    portStatus !== "conflict" &&
    sources.every((s) => s.verified)
  ) {
    plan.templateXml = unraidTemplate(plan, p, image);
  }
  return plan;
}

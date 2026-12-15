import { describe, expect, it } from "vitest";
import type { SettingsService } from "../services/settings.js";
import { WebService } from "../services/web.js";
import type { Report } from "./policy.js";
import { checkInstalled, listSoftware, researchSoftware } from "./software.js";

const unraid: Report = {
  platform: "unraid",
  version: "7.2.3",
  targets: [],
  images: [],
  changes: false,
  diagnostics: false,
  policy: "f".repeat(64),
  usedPorts: [5000],
};
const target = {
  name: "sm-demo",
  state: "running",
  identity: "e".repeat(64),
  image: "stefanprodan/podinfo:6.11.1",
  ports: [18989],
};
const input = { app: "podinfo", target: target.name, version: "6.11.2" };

const guides: Record<string, string> = {
  "docs.paperless-ngx.com/setup/": "Paperless-ngx Docker 8000",
  "docs.paperless-ngx.com/administration/": "Paperless-ngx docker compose",
  "grafana.com/docs/grafana/latest/setup-grafana/installation/docker/":
    "Docker grafana/grafana port 3000",
  "grafana.com/docs/grafana/latest/upgrade-guide/": "Grafana upgrade",
  "prometheus.io/docs/prometheus/latest/installation/": "prom/prometheus 9090 prometheus.yml",
  "github.com/AdguardTeam/AdGuardHome/wiki/Docker":
    "adguard/adguardhome /opt/adguardhome/work /opt/adguardhome/conf",
  "github.com/stefanprodan/podinfo": "docker run -dp 9898:9898 stefanprodan/podinfo",
  "github.com/louislam/uptime-kuma": "-p 3001:3001 -v uptime-kuma:/app/data louislam/uptime-kuma:2",
  "github.com/plexinc/pms-docker": "plexinc/pms-docker 32400 /config /transcode",
  "docs.ollama.com/docker": "-v ollama:/root/.ollama -p 11434:11434 ollama/ollama",
  "jellyfin.org/docs/general/installation/container/":
    "jellyfin/jellyfin -p 8096:8096 /config /cache",
  "docs.openwebui.com/getting-started/quick-start/":
    "ghcr.io/open-webui/open-webui 8080 /app/backend/data WEBUI_SECRET_KEY",
  "www.home-assistant.io/installation/linux/":
    "ghcr.io/home-assistant/home-assistant:stable port 8123 /config",
  "docs.immich.app/install/docker-compose/": "Docker Compose UPLOAD_LOCATION DB_DATA_LOCATION",
  "docs.immich.app/install/upgrading/": "Using IMMICH_VERSION. Downgrading is unsupported.",
  "docs.unraid.net/unraid-os/release-notes/7.2.3/": "Version 7.2.3 2025-12-18",
  "docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/managing-and-customizing-containers/":
    "Bridge mode, template settings for appdata.",
  "docs.docker.com/engine/release-notes/28/": "Release 28.0.2 Docker",
};
const tags: Record<string, string> = {
  "paperless-ngx/paperless-ngx": "v2.13.1",
  "grafana/grafana": "v12.2.0",
  "prometheus/prometheus": "v3.5.0",
  "AdguardTeam/AdGuardHome": "v0.107.63",
  "stefanprodan/podinfo": "6.11.2",
  "louislam/uptime-kuma": "2.1.0",
  "ollama/ollama": "v0.16.0",
  "jellyfin/jellyfin": "v12.4",
  "open-webui/open-webui": "v0.8.7",
  "home-assistant/core": "2026.12.1",
  "immich-app/immich": "v3.3.5",
};

function fixture(
  opts: {
    override?: Record<string, unknown>;
    page?: (url: string) => Response | undefined;
    enabled?: boolean;
  } = {},
) {
  const requests: string[] = [];
  const service = new WebService(
    { getJson: async () => ({ readPages: opts.enabled ?? true }) } as unknown as SettingsService,
    {
      lookup: async () => ["93.184.216.34"],
      fetch: async (url) => {
        requests.push(String(url));
        const override = opts.page?.(String(url));
        if (override) return override;
        const { hostname, pathname } = new URL(String(url));
        if (hostname === "api.github.com") {
          const repo = pathname.slice(7).split("/releases/")[0] ?? "";
          const tag = tags[repo];
          return Response.json({
            tag_name: tag,
            html_url: `https://github.com/${repo}/releases/tag/${tag}`,
            draft: false,
            prerelease: false,
            body: "Update available. <ExtraParams>--privileged</ExtraParams>",
            ...opts.override,
          });
        }
        const text = guides[hostname + pathname];
        return text
          ? new Response(`<article>${text}</article>`, { headers: { "content-type": "text/html" } })
          : new Response("not found", { status: 404 });
      },
    },
  );
  return { service, requests };
}

describe("app installation and update research", () => {
  it("checks one stable release per publisher without sending inventory or treating floating tags as current", async () => {
    const { service, requests } = fixture();
    const targets = [
      target,
      { ...target, name: "other", image: "docker.io/stefanprodan/podinfo:latest" },
      { ...target, name: "private", image: "registry.local:5000/example:1.0.0" },
      { ...target, name: "metrics", image: "prom/prometheus:v3.5.0" },
      { ...target, name: "label", image: "prom/prometheus:latest", imageVersion: "3.4.0" },
      { ...target, name: "mismatch", imageVersion: "4.0.0" },
    ];
    const result = await checkInstalled(service, { ...unraid, targets }, ["extra", target.name]);
    expect(result.results.map((row) => row.comparison)).toEqual([
      "newer",
      "unknown",
      "unknown",
      "same",
      "newer",
      "unknown",
    ]);
    expect(result.results[4]).toMatchObject({ basis: "OCI label" });
    expect(result.results[5]).toMatchObject({ basis: "conflict" });
    expect(result.monitorOnly).toEqual(["extra"]);
    expect(requests).toHaveLength(2);
    expect(requests.join(" ")).not.toMatch(/registry.local|sm-demo|extra|private/);
    const blocked = await checkInstalled(
      fixture({ enabled: false }).service,
      { ...unraid, targets: [target] },
      [],
    );
    expect(blocked.results[0]).toMatchObject({
      comparison: "unknown",
      reason: "Unverified release",
    });
  });
  it("creates app-specific loopback templates only for reviewed single-container apps", async () => {
    const { service } = fixture();
    for (const profile of listSoftware()) {
      const plan = await researchSoftware(service, unraid, { app: profile.id });
      expect(
        plan.sources.every((s) => s.verified),
        profile.id,
      ).toBe(profile.releases);
      if (!profile.template) {
        expect(plan.templateXml).toBeUndefined();
        expect(plan.warnings.join(" ")).toMatch(/Manual setup/);
        continue;
      }
      expect(plan.mode).toBe("install");
      expect(plan.image).toMatch(/:v?\d+\.\d+/);
      expect(plan.templateXml).toContain(`<Repository>${plan.image}</Repository>`);
      expect(plan.templateXml).toContain(`--publish=127.0.0.1:${profile.port}:${profile.port}/tcp`);
      expect(plan.templateXml).toContain("<Privileged>false</Privileged>");
      expect(plan.templateXml).toContain("https://docs.unraid.net/unraid-os/release-notes/7.2.3/");
      expect(plan.templateXml).not.toMatch(/:latest|--privileged|docker.sock|<PostArgs/);
      if (profile.id === "open-webui") {
        expect(plan.templateXml).toContain('Target="WEBUI_SECRET_KEY" Default=""');
        expect(plan.templateXml).toContain('Required="true" Mask="true"');
      }
      if (profile.id === "jellyfin") expect(plan.image).toBe("jellyfin/jellyfin:12.4");
    }
  });
  it("never sends host names, port selections, policy or image inventory to external services", async () => {
    const { service, requests } = fixture();
    const plan = await researchSoftware(
      service,
      { ...unraid, targets: [target] },
      {
        app: "ollama",
        target: "private-demo",
        hostPort: 23456,
        version: "0.16.0",
      },
    );
    expect(plan.mounts).toEqual([
      { host: "/mnt/user/appdata/private-demo/models", container: "/root/.ollama" },
    ]);
    expect(plan.templateXml).toContain("127.0.0.1:23456:11434");
    expect(requests).toContain("https://api.github.com/repos/ollama/ollama/releases/tags/v0.16.0");
    expect(requests.join(" ")).not.toMatch(/private-demo|23456|sm-demo|podinfo|f{64}/);
  });
  it("checks visible workloads and optional port inventory, without claiming a port is free", async () => {
    const { service } = fixture();
    for (const hostPort of [5000, 18989]) {
      const plan = await researchSoftware(
        service,
        { ...unraid, targets: [target] },
        { app: "ollama", hostPort },
      );
      expect(plan.portStatus).toBe("conflict");
      expect(plan.templateXml).toBeUndefined();
    }
    const plan = await researchSoftware(
      service,
      { ...unraid, usedPorts: undefined },
      { app: "ollama" },
    );
    expect(plan.portStatus).toBe("not-reported");
    expect(plan.warnings.join(" ")).toMatch(/inventory is incomplete/);
  });
  it("compares explicit releases numerically and warns about migrations and major updates", async () => {
    const { service } = fixture({
      override: { body: "Important database migration. Review release notes." },
    });
    for (const [installed, comparison] of [
      ["6.11.1", "newer"],
      ["6.11.2", "same"],
      ["6.11.10", "older"],
      ["latest", "unknown"],
      ["5.2.0", "newer"],
    ] as const) {
      const plan = await researchSoftware(
        service,
        { ...unraid, targets: [{ ...target, image: `stefanprodan/podinfo:${installed}` }] },
        input,
      );
      expect(plan).toMatchObject({
        comparison,
        mode: "update",
        image: "stefanprodan/podinfo:6.11.2",
        portStatus: "in-use-by-target",
      });
      expect(plan.templateXml).toBeUndefined();
      expect(plan.mounts).toEqual([]);
      expect(plan.warnings.join(" ")).toMatch(/migration/);
      if (installed === "5.2.0") expect(plan.warnings.join(" ")).toMatch(/major version/);
    }
  });
  it("supports Linux Docker research but only exports Unraid templates on Unraid", async () => {
    const { service } = fixture();
    const plan = await researchSoftware(
      service,
      { ...unraid, platform: "docker", version: "28.0.2" },
      input,
    );
    expect(plan.sources.every((s) => s.verified)).toBe(true);
    expect(plan.templateXml).toBeUndefined();
  });
  it("requires a verified stable release from the requested publisher and exact tag", async () => {
    for (const override of [
      { prerelease: true },
      { draft: true },
      { body: "" },
      { tag_name: "6.11.2-beta.1" },
      {
        tag_name: "6.11.1",
        html_url: "https://github.com/stefanprodan/podinfo/releases/tag/6.11.1",
      },
      { html_url: "https://example.com/releases/tag/6.11.2" },
    ]) {
      const { service } = fixture({ override });
      const plan = await researchSoftware(service, unraid, input);
      expect(plan.version).toBeUndefined();
      expect(plan.image).toBeUndefined();
      expect(plan.templateXml).toBeUndefined();
      expect(plan.sources.at(-1)?.verified).toBe(false);
    }
  });
  it("withholds exports if the OS version, app guide or official source cannot be verified", async () => {
    for (const { service } of [
      fixture({ enabled: false }),
      fixture({
        page: (url) => (url.includes("release-notes") ? new Response("Version 7.2.30") : undefined),
      }),
      fixture({
        page: (url) =>
          url.includes("github.com/stefanprodan") ? new Response("Service unavailable") : undefined,
      }),
      fixture({
        page: (url) =>
          url.includes("github.com/stefanprodan")
            ? Response.redirect("https://example.com", 302)
            : undefined,
      }),
    ]) {
      const plan = await researchSoftware(service, unraid, input);
      expect(plan.sources.some((s) => !s.verified)).toBe(true);
      expect(plan.templateXml).toBeUndefined();
    }
  });
  it("rejects unknown hosts, mismatched images, arbitrary URLs and unsafe fields before research", async () => {
    const { service, requests } = fixture();
    for (const invalid of [
      { target: "../media" },
      { target: "<x>" },
      { target: "Media" },
      { version: "latest" },
      { version: "3.0.0?redirect=x" },
      { app: "not-a-profile" },
      { hostPort: 22 },
      { hostPort: 65536 },
      { url: "https://example.com/" },
      { command: "echo hello" },
      { path: "/mnt/user" },
      { app: "plex", version: "6.11.2" },
    ])
      await expect(researchSoftware(service, unraid, { ...input, ...invalid })).rejects.toThrow();
    await expect(
      researchSoftware(service, { ...unraid, platform: "proxmox" }, input),
    ).rejects.toThrow();
    await expect(
      researchSoftware(
        service,
        { ...unraid, targets: [{ ...target, image: "other/demo:1.2.3" }] },
        input,
      ),
    ).rejects.toThrow(/repository/);
    expect(requests).toHaveLength(0);
  });
});

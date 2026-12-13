import type { ServerDetail } from "@shipmate/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ServersPage } from "./Servers.js";

let hosts: ServerDetail[] = [];
let pending: unknown[] = [];
vi.mock("../approvals.js", () => ({ useApprovals: () => ({ pending }) }));
vi.mock("../lib/useResource.js", () => ({
  useResource: () => ({ data: { hosts }, loading: false, error: null }),
}));

const host: ServerDetail = {
  id: "tower-id",
  name: "tower",
  platform: "unraid",
  version: "7.2.3",
  native: false,
  online: true,
  lastSeen: "2026-12-13T00:00:00Z",
  backups: true,
  logAnalysis: true,
  changes: true,
  diagnostics: false,
  autoRestart: [],
  protectedTargets: [],
  images: [],
  notes: "",
  targets: [{ name: "Bridge", state: "running", health: "unhealthy", rollback: "update" }],
  agents: [
    {
      slug: "admin-agent",
      name: "Server specialist",
      access: "manage",
      policy: { monitor: true, investigate: false, restartTargets: [] },
    },
  ],
  availableMiB: 1024,
  totalMiB: 8192,
  diskUsedPercent: 62,
  load: 1.1,
  findings: [
    {
      code: "health",
      severity: "critical",
      target: "Bridge",
      title: "Health check failed",
      evidence: "Unhealthy workload",
      advice: "Inspect the probe.",
    },
  ],
  history: [{ at: "2026-12-13T00:00:00Z", kind: "recovery", summary: "Storage recovered" }],
};

function render(...list: ServerDetail[]) {
  hosts = list;
  return renderToStaticMarkup(<ServersPage />);
}

describe("Servers dashboard", () => {
  it("offers read-only onboarding before pairing", () => {
    const html = render();
    expect(html).toContain("Connect your first server");
    expect(html).toContain("#/crew/captain/settings");
    expect(html).not.toContain("Server Doctor");
  });
  it("links pending server changes to their original chat and excludes other approvals", () => {
    pending = [
      { id: "p1", conversationId: "c1", summary: "Restart Bridge", serverChange: {} },
      { id: "p2", summary: "Other approval" },
    ];
    const html = render(host);
    pending = [];
    expect(html).toContain("#/bridge/c1");
    expect(html).toContain("Restart Bridge");
    expect(html).not.toContain("Other approval");
  });
  it("uses the reported metrics, evidence, history and exact workload names", () => {
    const html = render(host);
    for (const text of [
      "88%",
      "62%",
      "1.10",
      "Bridge",
      "Health check failed",
      "Inspect the probe.",
      "Storage recovered",
      "Copy recovery prompt",
      "#/crew/admin-agent/settings",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("NaN");
  });
  it("omits recovery prompts for protected or read-only workloads", () => {
    for (const h of [
      { ...host, protectedTargets: ["Bridge"] },
      { ...host, changes: false },
    ]) {
      const html = render(h);
      expect(html).not.toContain("Copy recovery prompt");
      expect(html).toContain("Copy diagnosis prompt");
    }
  });
  it("keeps stale readings and commands off the offline view", () => {
    const html = render({ ...host, online: false });
    expect(html).toContain("No recent report");
    expect(html).toContain("Storage recovered");
    for (const text of ["62%", "Server Doctor", "Copy recovery prompt", "Health check failed"])
      expect(html).not.toContain(text);
  });
  it("distinguishes missing readings from zero and escapes stored notes", () => {
    const html = render({
      ...host,
      native: true,
      availableMiB: undefined,
      totalMiB: undefined,
      diskUsedPercent: undefined,
      cpuPercent: 0,
      notes: "<script>unsafe</script>",
    });
    expect(html).toContain("No reading");
    expect(html).toContain(">0%</dd>");
    expect(html).toContain("&lt;script&gt;unsafe");
    expect(html).not.toContain("<script>unsafe");
  });
});

import { monitorDefaults, type ServerDetail } from "@shipmate/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HostAccessCard } from "../components/HostAccessCard.js";
import { ServerAlerts } from "../components/ServerAlerts.js";
import { ServerInstructions } from "../components/ServerHelp.js";
import { JournalRows } from "../components/ServerJournal.js";
import { ServerMonitoring } from "../components/ServerMonitoring.js";
import { Doctor } from "../components/ServerOverview.js";
import { ServerScope, WorkloadSelection } from "../components/ServerScope.js";
import { SshRepairs } from "../components/SshRepairs.js";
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
  it("distinguishes a missing report, a terminal without actions and a ready connector", () => {
    const access = (state: Partial<ServerDetail>) =>
      renderToStaticMarkup(
        <SshRepairs
          host={{
            ...host,
            id: "aabbaa11-1234-5678-1234-000000000000",
            configurationCheck: "b".repeat(64),
            connectorSha: "a".repeat(64),
            ssh: {
              enabled: true,
              publicKey: "test",
              address: "root@tower:22",
              hostMode: "terminal",
              scripts: true,
            },
            ...state,
          }}
          saved={() => {}}
        />,
      );
    const waiting = access({ online: false, changes: false });
    expect(waiting).toContain("Waiting for host report");
    expect(waiting).not.toMatch(
      /actions are off|setup incomplete|Copy combined setup|Request terminal commands|enable changes/,
    );
    const partial = access({ changes: false });
    expect(partial).toContain("Terminal setup incomplete");
    expect(partial).toContain("Copy combined setup command");
    expect(partial).toContain("Type TERMINAL");
    expect(partial).not.toMatch(
      /Type add|Type allow|Request terminal commands|Nginx Proxy Manager/,
    );
    const ready = access({});
    expect(ready).toContain("Host terminal enabled");
    expect(ready).toContain("Request terminal commands");
    expect(ready).toContain("Nginx Proxy Manager");
    expect(ready).not.toContain("Copy combined setup command");
    const granted = access({ agents: host.agents.map((a) => ({ ...a, hostTerminal: true })) });
    expect(granted).toContain("Can request commands · Server specialist");
  });
  it("shows monitoring guidance and distinguishes fresh measurements from stale data", () => {
    const renderMonitoring = (fresh: boolean) => {
      const h: ServerDetail = {
        ...host,
        monitoring: {
          policy: { ...monitorDefaults, rate: 0.12 },
          received: 1000,
          volumes: [],
          pending: [],
          sensors: fresh
            ? {
                checks: [
                  { kind: "power", name: "meter", watts: 120 },
                  { kind: "backup", name: "daily", ageHours: 1, verified: true, ok: true },
                ],
                unavailable: [],
              }
            : undefined,
        },
      };
      return renderToStaticMarkup(
        <ServerMonitoring
          host={h}
          hosts={[h, { ...host, id: "other" }]}
          select={() => {}}
          history={() => {}}
          reload={async () => {}}
        />,
      );
    };
    const html = renderMonitoring(true);
    for (const copy of [
      "Investigate with AI",
      "Agent supervision",
      "Server comparison",
      "Maintenance window",
      "Checksum matched",
      "Restore untested",
      "$10.37",
      "Download shipmate-monitor.py",
      "Weekly Discord summary",
    ])
      expect(html).toContain(copy);
    const stale = renderMonitoring(false);
    expect(stale).toContain("Stale or awaiting fresh data");
    expect(stale).not.toContain("$10.37");
  });
  it("shows every supported Discord choice and checks only the saved selections", () => {
    const renderAlerts = (discord: ServerDetail["discord"]) =>
      renderToStaticMarkup(<ServerAlerts host={{ ...host, discord }} reload={async () => {}} />);
    const html = renderAlerts({
      mode: "custom",
      events: ["disk.critical", "disk.cleared", "online"],
    });
    expect(html).not.toContain("<select");
    expect(html.match(/type="checkbox"/g)).toHaveLength(44);
    expect(html.match(/checked=""/g)).toHaveLength(3);
    expect(html).toMatch(/aria-label="Low disk space · Critical"[^>]*checked=""/);
    expect(html).not.toMatch(/aria-label="Low disk space · Warning"[^>]*checked=""/);
    expect(html).toMatch(/aria-label="High CPU usage · Cleared"[^>]*disabled=""/);
    expect(html).not.toContain("High CPU usage · Critical");
    expect(html).toContain("Select all");
    expect(html).toContain("Clear all");
    expect(renderAlerts({ mode: "all" })).toContain("44 of 44 selected");
    expect(renderAlerts({ mode: "only" })).toContain("9 of 44 selected");
    expect(renderAlerts({ mode: "custom", events: [] })).toContain("Paused");
    expect(renderAlerts(undefined)).toContain("18 of 44 selected");
  });
  it("offers a distinct host-only path and opt-in discovery for every platform", () => {
    for (const platform of ["docker", "unraid", "proxmox", "truenas"] as const) {
      const html = renderToStaticMarkup(
        <ServerScope platform={platform} scope="host" select={() => {}} />,
      );
      expect(html).toMatch(/<input[^>]*aria-label="Host status only"[^>]* checked=""/);
      const noun =
        platform === "proxmox" ? "guests" : platform === "truenas" ? "apps" : "containers";
      expect(html).toContain(`Find ${noun} automatically`);
    }
    const list = renderToStaticMarkup(
      <WorkloadSelection
        platform="docker"
        containers={["one", "two"]}
        busy={false}
        changes={false}
        confirm={() => {}}
      />,
    );
    const guests = renderToStaticMarkup(
      <WorkloadSelection
        platform="proxmox"
        containers={["vm:101", "ct:100"]}
        labels={{ "vm:101": "storage" }}
        busy={false}
        changes={false}
        confirm={() => {}}
      />,
    );
    for (const label of ["Choose guests", "Filter guests", "storage", "vm:101", "ct:100"])
      expect(guests).toContain(label);
    expect(list).not.toContain("checked");
    expect(list).toContain("0 of 2 selected");
    expect(list).toContain("Select all");
    expect(list).toContain("Continue with host status only");
  });
  it("offers in-app help before and after pairing, offline and in agent settings", () => {
    const empty = render();
    const settings = renderToStaticMarkup(<HostAccessCard slug="captain" />);
    for (const html of [empty, settings, render(host), render({ ...host, online: false })]) {
      expect(html).toContain('aria-haspopup="dialog"');
      expect(html).toContain("Help</button>");
      expect(html).toContain("Server help</h2>");
      expect(html).toContain("Connect a server");
      expect(html).not.toContain("Copy one-time code");
    }
  });
  it("bundles the help topics and shows the relevant local setup instructions", () => {
    for (const [platform, native, instruction] of [
      ["unraid", false, "local Docker tools"],
      ["unraid", true, "unraid-api.sh"],
      ["docker", false, "Linux Docker host"],
      ["proxmox", false, "vm:101"],
      ["truenas", false, "midclt"],
    ] as const) {
      const html = renderToStaticMarkup(<ServerInstructions platform={platform} native={native} />);
      for (const text of [
        "Connect a server",
        "Agent access",
        "Health and alerts",
        "Apps and updates",
        "Backups and rollback",
        "Troubleshooting",
        instruction,
        "Inspect only",
        "Copy setup command",
        "One-time code (hidden)",
        "Get setup command",
      ])
        expect(html).toContain(text);
      if (!native) expect(html).not.toContain("unraid-api.sh");
    }
  });
  it("offers read-only onboarding before pairing", () => {
    const html = render();
    expect(html).toContain("Connect your first server");
    expect(html).toContain("Connect a server");
    expect(html).toContain("Run one command");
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
  it("links the exact issue count to expanded warnings without informational findings", () => {
    const h = {
      ...host,
      findings: [
        ...host.findings.map((f) => ({ ...f, issueId: "issue-1" })),
        {
          target: "server",
          severity: "info" as const,
          code: "hint",
          title: "Information only",
          evidence: "",
          advice: "",
        },
      ],
    };
    expect(render(h)).toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*1 issue flagged/);
    const html = renderToStaticMarkup(<Doctor host={h} flaggedOnly onIssue={() => {}} />);
    expect(html).toContain("Flagged issues");
    expect(html).toContain("Inspect the probe.");
    expect(html.match(/View timeline/g)).toHaveLength(1);
    expect(html).toMatch(/<details[^>]*open=/);
    expect(html).not.toContain("Information only");
    expect(render({ ...h, findings: [] })).not.toMatch(/\d+ issues? flagged/);
  });
  it("distinguishes unresolved issues, successful actions and owner notes in history", () => {
    const base = {
      at: "2026-12-13T01:00:00Z",
      summary: "Check disk",
      detail: null,
      target: "server",
      severity: "warning" as const,
      endedAt: null,
      issueId: null,
    };
    const html = renderToStaticMarkup(
      <JournalRows
        onIssue={() => {}}
        rows={[
          { ...base, id: "1", kind: "issue", outcome: null },
          { ...base, id: "2", kind: "repair", outcome: "completed" },
          { ...base, id: "3", kind: "note", outcome: "repaired", issueId: "1" },
          { ...base, id: "4", kind: "note", outcome: "follow-up" },
        ]}
      />,
    );
    for (const text of ["Unresolved", "Action · completed", "Owner note · repaired"])
      expect(html).toContain(text);
    expect(html).not.toContain("Cleared");
    expect(html.match(/View timeline/g)).toHaveLength(2);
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

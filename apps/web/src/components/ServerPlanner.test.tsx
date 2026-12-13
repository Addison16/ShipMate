import type { ServerDetail, SoftwarePlan } from "@shipmate/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ServerPlanner, SoftwareReview } from "./ServerPlanner.js";

const older = "stefanprodan/podinfo:1.0.0";
const newer = "stefanprodan/podinfo:1.1.0";
const host: ServerDetail = {
  id: "1",
  name: "tower",
  platform: "unraid",
  version: "7.2.3",
  online: true,
  lastSeen: null,
  targets: [],
  images: [older, newer],
  diagnostics: false,
  changes: true,
  native: false,
  backups: true,
  logAnalysis: false,
  autoRestart: [],
  protectedTargets: [],
  notes: "",
  agents: [
    {
      name: "Operator",
      slug: "operator",
      access: "manage",
      policy: { monitor: false, investigate: false, restartTargets: [] },
    },
  ],
  findings: [],
  history: [],
};
const plan: SoftwarePlan = {
  profile: {
    id: "podinfo",
    name: "Podinfo",
    repository: "stefanprodan/podinfo",
    port: 9898,
    description: "Test",
    template: true,
    releases: true,
  },
  target: "sm-test",
  mode: "install",
  version: "1.1.0",
  image: newer,
  comparison: "new",
  hostPort: 18080,
  containerPort: 9898,
  portStatus: "no-conflict-seen",
  mounts: [],
  sources: [
    {
      url: "https://docs.unraid.net/",
      label: "Unraid documentation",
      verified: true,
      excerpt: "<script>bad()</script>",
    },
  ],
  warnings: ["Test caution"],
  steps: ["Check the service"],
  templateXml: "<Container><Name>sm-test</Name></Container>",
};
const review = (h: Partial<ServerDetail> = {}, p: Partial<SoftwarePlan> = {}) =>
  renderToStaticMarkup(<SoftwareReview host={{ ...host, ...h }} plan={{ ...plan, ...p }} />);

describe("server app planner", () => {
  it("explains why the server cannot be inspected or planned against", () => {
    const render = (h: Partial<ServerDetail>) =>
      renderToStaticMarkup(<ServerPlanner host={{ ...host, ...h }} />);
    expect(render({ online: false })).toContain("Reconnect tower");
    expect(render({ platform: "proxmox" })).toContain("pair the guest separately");
    expect(render({ platform: "truenas" })).toContain("TrueNAS console");
    expect(render({})).toContain("Loading app profiles");
  });
  it("shows the verified source, planned port route and a safe preview of the exact draft", () => {
    const html = review();
    expect(html).toContain("Download Unraid template");
    expect(html).toContain("Preview my-sm-test.xml");
    expect(html).toContain("&lt;Container&gt;");
    expect(html).toContain("Copy test launch request");
    expect(html).toContain("127.0.0.1:18080 mapped to 9898");
    expect(html).toContain('href="https://docs.unraid.net/"');
    expect(html).toContain("&lt;script&gt;bad()");
    expect(html).not.toContain("<script>");
  });
  it("never offers a conflicting, unchecked or unavailable template, and renders evidence as plain text", () => {
    const unchecked = review(
      {},
      { sources: [{ url: "javascript:bad()", label: "Documentation", verified: false }] },
    );
    expect(unchecked).not.toContain("javascript:");
    for (const html of [
      unchecked,
      review({}, { templateXml: undefined }),
      review({ platform: "docker" }),
      review({ protectedTargets: [plan.target] }),
      review({}, { portStatus: "conflict" }),
    ])
      expect(html).not.toContain("Download Unraid template");
    expect(unchecked).toContain("Copy review request");
    expect(review({}, { portStatus: "conflict" })).toContain("Port in use");
    expect(review({}, { portStatus: "not-reported" })).not.toContain("Copy test launch request");
    expect(review({ native: true })).toContain("Do not make any changes");
  });
  it("offers an update prompt only for a permitted, managed image replacement", () => {
    const running = { name: plan.target, state: "running", managed: true, image: older };
    const update: Partial<SoftwarePlan> = {
      mode: "update",
      comparison: "newer",
      installedImage: older,
      installedVersion: "1.0.0",
      portStatus: "in-use-by-target",
    };
    const check = (h: Partial<ServerDetail>) => review({ targets: [running], ...h }, update);
    expect(check({})).toContain("Copy update request");
    expect(check({})).not.toContain("Download Unraid template");
    for (const html of [
      check({ backups: false }),
      check({ changes: false }),
      check({ agents: [] }),
      check({ images: [newer] }),
      check({ targets: [{ ...running, managed: false }] }),
      check({ protectedTargets: [plan.target] }),
      review({ targets: [running] }, { ...update, comparison: "older" }),
      review({ targets: [running] }, { ...update, installedVersion: "0.9.0" }),
    ])
      expect(html).toContain("Copy review request");
  });
});

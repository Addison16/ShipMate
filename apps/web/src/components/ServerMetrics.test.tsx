import type { ServerDetail } from "@shipmate/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ServerMetrics } from "./ServerMetrics.js";

const base: ServerDetail = {
  id: "id",
  name: "tower",
  platform: "unraid",
  version: "7.2.3",
  native: false,
  online: true,
  lastSeen: null,
  backups: false,
  logAnalysis: false,
  changes: false,
  diagnostics: false,
  autoRestart: [],
  protectedTargets: [],
  images: [],
  notes: "",
  targets: [
    { name: "app", state: "running" },
    { name: "other", state: "exited" },
  ],
  agents: [],
  findings: [],
  history: [],
};
const render = (report: Partial<ServerDetail>) =>
  renderToStaticMarkup(<ServerMetrics host={{ ...base, ...report }} />);

describe("Server metrics", () => {
  it("keeps SSH presence separate from stopped workloads", () => {
    expect(
      render({ targets: [...base.targets, { name: "extra", state: "present", sshOnly: true }] }),
    ).toContain("1 running · 1 without a current state");
  });
  it("uses host readings and gives the exact report times in a table", () => {
    const html = render({
      cpuCount: 16,
      cpuPercent: 33,
      gpuCount: 2,
      gpuPercent: 0,
      availableMiB: 2048,
      totalMiB: 8192,
      diskUsedPercent: 73,
      samples: [
        { at: 1_000, cpu: 19, gpu: 97, memory: 68, disk: 72 },
        { at: 11_000, cpu: 33, gpu: 0, memory: 75, disk: 73 },
      ],
    });
    for (const text of [
      "16 logical CPUs",
      "Busiest of 2 GPUs",
      "6.0 of 8.0 GiB",
      "27% free",
      "1 / 2 workloads running",
      "2 reports · 10s",
      "Local time",
      ">0%</dd>",
      ">97%</td>",
    ])
      expect(html).toContain(text);
    expect(html.match(/<linearGradient/g)).toHaveLength(4);
    expect(html.indexOf(">33%</td>")).toBeLessThan(html.indexOf(">19%</td>"));
  });
  it("leaves gaps for missing readings and long interruptions", () => {
    const html = render({
      cpuPercent: 9,
      samples: [
        { at: 0, cpu: 1 },
        { at: 10000, cpu: 2 },
        { at: 20000 },
        { at: 30000, cpu: 4 },
        { at: 90000, cpu: 9 },
      ],
    });
    expect(html.match(/stroke-linejoin="round" vector-effect="non-scaling-stroke"/g)).toHaveLength(
      3,
    );
    expect(html).toContain("1m 30s");
    expect(html).toContain("<td>—</td>");
  });
  it("preserves the prior trend while flagging a missing current reading", () => {
    const html = render({ samples: [{ at: 0, gpu: 83 }, { at: 10_000, gpu: 26 }, { at: 20_000 }] });
    expect(html).toContain("linearGradient");
    expect(html).toContain("No reading");
    expect(html).not.toContain(">26%</dd>");
    expect(html).toContain(">26%</td>");
  });
  it("shows initial values without inventing a trend or a GPU", () => {
    const html = render({ cpuPercent: 0, samples: [{ at: 10000, cpu: 0 }] });
    expect(html).toContain(">0%</dd>");
    expect(html).toContain("No reading");
    expect(html).not.toMatch(/GPU|NaN|linearGradient|View readings/);
  });
});

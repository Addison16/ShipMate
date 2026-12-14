import type { ServerDetail, ServerWorkload } from "@shipmate/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContainerControls } from "./ContainerControls.js";

const host: ServerDetail = {
  id: "tower-id",
  name: "tower",
  platform: "unraid",
  version: "7.2.3",
  native: false,
  online: true,
  lastSeen: null,
  backups: false,
  logAnalysis: false,
  changes: true,
  diagnostics: false,
  autoRestart: [],
  protectedTargets: [],
  images: [],
  notes: "",
  targets: [],
  agents: [],
  findings: [],
  history: [],
};
const render = (
  overrides: Partial<ServerDetail> = {},
  workload: Partial<ServerWorkload> = {},
  expanded = true,
) =>
  renderToStaticMarkup(
    <ContainerControls
      host={{ ...host, ...overrides }}
      target={{ name: "web", state: "running", ...workload }}
      expanded={expanded}
    />,
  );

describe("Container controls", () => {
  it("offers a review only for supported Docker actions in the current state", () => {
    for (const platform of ["docker", "unraid"] as const) {
      const html = render({ platform });
      expect(html).toContain("Restart</button>");
      expect(html).toContain("Stop</button>");
      expect(html).not.toContain("Start</button>");
      expect(html).not.toMatch(/Confirm (start|stop|restart)<\/button>/i);
      expect(html).toContain("Review before applying");
      for (const state of ["exited", "STOPPED", "created"]) {
        const stopped = render({ platform }, { state });
        expect(stopped).toContain("Start</button>");
        expect(stopped).not.toMatch(/(Restart|Stop)<\/button>/);
      }
      expect(render({ platform }, { state: "paused" })).toContain("No power controls");
    }
  });
  it("respects protections, changes and the native restart capability", () => {
    const read = render({ changes: false });
    const locked = render({ protectedTargets: ["web"] });
    expect(read).toContain("Read-only connector");
    expect(locked).toContain("Protected container");
    for (const html of [read, locked]) expect(html).not.toMatch(/(Restart|Stop|Start)<\/button>/);
    const native = render({ native: true, nativeRestart: false });
    expect(native).toContain("Stop</button>");
    expect(native).not.toContain("Restart</button>");
    expect(render({ native: true, nativeRestart: true })).toContain("Restart</button>");
  });
  it("requires a separate local log grant and an expanded workload", () => {
    const opted = { logs: true };
    const html = render({ changes: false }, opted);
    expect(html).toContain("View logs");
    expect(html).toContain("May contain sensitive data");
    expect(html).not.toContain("<pre");
    expect(render({ logAnalysis: true })).not.toContain("View logs");
    expect(render({ native: true }, opted)).not.toContain("View logs");
    expect(render({}, opted, false)).not.toContain("View logs");
  });
  it("omits the controls for offline or non-Docker hosts", () => {
    for (const overrides of [
      { online: false },
      { platform: "proxmox" },
      { platform: "truenas" },
    ] as const)
      expect(render(overrides, { logs: true })).toBe("");
  });
});

import { describe, expect, it } from "vitest";
import type { Report } from "./policy.js";
import { ServerSkill, serverSkill } from "./server-skills.js";

const docker: Report = {
  platform: "docker",
  version: "28.0.2",
  policy: "a".repeat(64),
  targets: [],
  changes: true,
  diagnostics: false,
  images: [],
  sshHostMode: "terminal",
  sshScripts: true,
};
const grants = { checks: true, terminal: true };
describe("built-in server procedures", () => {
  it("covers every task and only offers the terminal to authorized local agents", () => {
    for (const skill of ServerSkill.options) {
      for (const report of [
        docker,
        { ...docker, platform: "unraid" as const },
        { ...docker, platform: "unraid" as const, native: true },
        { ...docker, platform: "proxmox" as const, version: "9.1.0" },
        { ...docker, platform: "truenas" as const, version: "25.10.1" },
      ]) {
        const guide = serverSkill(skill, report, "manage", grants);
        expect(guide.refs.length).toBeGreaterThan(0);
        for (const url of guide.refs) expect(new URL(url).protocol).toBe("https:");
        const local = ["docker", "unraid"].includes(report.platform) && !report.native;
        expect(!!guide.terminal).toBe(local && skill !== "updates");
        expect(serverSkill(skill, report, "inspect", grants).terminal).toBeUndefined();
        expect(
          serverSkill(skill, report, "manage", { ...grants, terminal: false }).terminal,
        ).toBeUndefined();
        expect(
          serverSkill(skill, { ...report, changes: false }, "manage", grants).terminal,
        ).toBeUndefined();
      }
    }
  });
  it("uses the reported train and distinguishes relay controls from local Docker", () => {
    expect(
      serverSkill(
        "update",
        { ...docker, platform: "truenas", version: "25.10.2" },
        "manage",
        grants,
      ).refs,
    ).toContain("https://api.truenas.com/v25.10/api_methods_app.upgrade.html");
    const relay = { ...docker, platform: "unraid" as const, native: true };
    expect(serverSkill("repair", relay, "manage", grants).steps).not.toContain("restart");
    expect(
      serverSkill("repair", { ...relay, nativeRestart: true }, "manage", grants).steps,
    ).toContain("restart");
    expect(serverSkill("updates", docker, "manage", grants).authority).toContain("Read-only");
  });
});

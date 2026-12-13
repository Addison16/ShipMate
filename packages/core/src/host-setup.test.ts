import { describe, expect, it } from "vitest";
import { type HostSetup, setupProblem, validConnectorUrl } from "./host-setup.js";

const plan: HostSetup = {
  name: "tower",
  url: "http://127.0.0.1:3000",
  platform: "unraid",
  targets: [],
  changes: false,
};
describe("server setup validation", () => {
  it("accepts local published ports and trusted HTTPS syntax only", () => {
    for (const origin of [
      plan.url,
      "http://127.0.0.1",
      "https://NAS.home.arpa:65535",
      "https://192.168.0.1",
    ])
      expect(validConnectorUrl(origin)).toBe(true);
    for (const origin of [
      "http://localhost:3000",
      "http://127.1",
      "http://192.168.1.2",
      "https://server/path",
      "https://server?secret",
      "https://user@server",
      "https://.example",
      "https://server:0",
      "https://0x7f000001",
      "https://server:65536",
      "https://server'$(id)",
      "https://server\n",
    ])
      expect(validConnectorUrl(origin)).toBe(false);
  });
  it("accepts host-only monitoring and platform-specific names", () => {
    expect(setupProblem(plan)).toBeNull();
    expect(setupProblem({ ...plan, changes: true })).toMatch(/workload/);
    for (const [platform, target, bad] of [
      ["docker", "media-test_1", "media*"],
      ["unraid", "Plex.1", "vm:100"],
      ["proxmox", "ct:101", "ct:0"],
      ["truenas", "media", "BAD_ID"],
    ] as const) {
      expect(setupProblem({ ...plan, platform, targets: [target], changes: true })).toBeNull();
      expect(setupProblem({ ...plan, platform, targets: [bad] })).toBeTruthy();
    }
    expect(setupProblem({ ...plan, targets: ["web", "web"] })).toMatch(/once/);
    expect(
      setupProblem({ ...plan, targets: Array.from({ length: 81 }, (_, i) => `test-${i}`) }),
    ).toMatch(/80/);
  });
  it("keeps native Unraid addresses separate from the Shipmate URL", () => {
    expect(setupProblem({ ...plan, apiUrl: "https://tower.internal/graphql" })).toBeNull();
    for (const apiUrl of [
      "http://tower.local/graphql",
      "https://example.com/admin/graphql",
      "https://user:secret@example.com/graphql",
      "https://example.com/graphql#x",
    ]) {
      expect(setupProblem({ ...plan, apiUrl })).toMatch(/Unraid HTTPS/);
    }
  });
});

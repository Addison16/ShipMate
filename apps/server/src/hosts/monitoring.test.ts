import { MonitorPolicySchema, monitorDefaults, powerEstimate, SensorBatch } from "@shipmate/core";
import { describe, expect, it, vi } from "vitest";
import type { SettingsService } from "../services/settings.js";
import type { ServerJournal } from "./journal.js";
import { IncidentTracker } from "./monitor.js";
import { forecast, HostMonitor, suppressed } from "./monitoring.js";
import type { Report } from "./policy.js";

const time = Date.parse("2026-12-14T08:30:00Z");
function fixture() {
  const memory = new Map<string, unknown>();
  const settings = {
    getJson: async (k: string) => structuredClone(memory.get(k)),
    setJson: async (k: string, v: unknown) => {
      memory.set(k, v);
    },
  };
  const logs = {
    notice: vi.fn(),
    verdict: vi.fn(),
    summary: vi.fn(async () => "Weekly statistics"),
  };
  const create = () =>
    new HostMonitor(
      "tower",
      settings as unknown as SettingsService,
      logs as unknown as ServerJournal,
    );
  return { monitor: create(), create, logs };
}
const report = (diskUsedPercent = 10): Report => ({
  platform: "docker",
  policy: "a".repeat(64),
  version: "28.0.0",
  diagnostics: false,
  changes: false,
  images: [],
  diskUsedPercent,
  targets: [{ name: "app", state: "running", health: "healthy", identity: "b".repeat(64) }],
});
const endpoint = (ok: boolean): SensorBatch => ({
  checks: [{ name: "app", kind: "endpoint", ok, ms: 12, status: ok ? 200 : 503 }],
  unavailable: [],
});
describe("host monitoring", () => {
  it("resolves a monitored SSH health issue only on positive evidence without granting controls", () => {
    const { monitor } = fixture();
    const tracker = new IncidentTracker();
    const sample = (health?: string) => {
      const reading = monitor.read(report(), undefined, monitorDefaults, time, [
        { name: "watched", sshOnly: true, state: "running", health },
      ]);
      expect(reading.report.targets.map((t) => t.name)).toEqual(["app"]);
      return tracker.sample(reading.findings, reading.report);
    };
    expect(sample("unhealthy").raised).toMatchObject([{ target: "watched", code: "unhealthy" }]);
    expect(sample().resolved).toHaveLength(0);
    expect(sample("healthy").resolved).toMatchObject([{ target: "watched", code: "unhealthy" }]);
  });
  it("rejects ambiguous readings, private fields and invalid settings", () => {
    for (const batch of [
      { checks: [], unavailable: [] },
      { ...endpoint(true), unavailable: ["app"] },
      { checks: [{ ...endpoint(true).checks[0], url: "http://localhost" }], unavailable: [] },
      { checks: [{ kind: "volume", name: "cache", freeGiB: 200, totalGiB: 100 }], unavailable: [] },
      { checks: [], unavailable: ["../secret"] },
    ])
      expect(SensorBatch.safeParse(batch).success).toBe(false);
    expect(MonitorPolicySchema.safeParse({ ...monitorDefaults, diskWarning: 99 }).success).toBe(
      false,
    );
    expect(
      suppressed({ ...monitorDefaults, quietUntil: time + 1, quietWarningsOnly: true }, time),
    ).toBe("warnings");
    expect(suppressed({ ...monitorDefaults, quietUntil: time }, time)).toBe("none");
    expect(powerEstimate(120, 0.12).cost).toBeCloseTo(10.368);
  });
  it("delays only continuous warnings, critical overrides delay and a gap resets the timer", () => {
    const { monitor } = fixture();
    const p = { ...monitorDefaults, diskWarning: 70, holdSeconds: 30 };
    const first = monitor.read(report(80), undefined, p, time);
    expect(first.findings).toHaveLength(0);
    const second = monitor.read(report(80), first, p, time + 30000);
    expect(second.findings[0]?.severity).toBe("warning");
    expect(monitor.read(report(80), second, p, time + 85000).findings).toHaveLength(0);
    expect(monitor.read(report(97), undefined, p, time + 90000).findings[0]?.severity).toBe(
      "critical",
    );
  });
  it("tracks individual capacity trends across restarts and drops estimates on resize or growth reversal", async () => {
    const { monitor, create } = fixture();
    const sample = (freeGiB: number): SensorBatch => ({
      checks: [{ kind: "volume", name: "cache", totalGiB: 100, freeGiB }],
      unavailable: [],
    });
    await monitor.accept(sample(40), time - 86400000);
    await monitor.accept(sample(35), time - 43200000);
    const resumed = create();
    await resumed.init();
    await resumed.accept(sample(30), time);
    expect(resumed.view(undefined, undefined, time).volumes[0]).toMatchObject({
      dailyGiB: 10,
      days: 3,
    });
    expect(resumed.read(report(), undefined, undefined, time).findings[0]?.code).toBe("forecast");
    const points = [
      { at: time - 86400000, total: 100, free: 20 },
      { at: time - 36000000, total: 100, free: 30 },
    ];
    expect(forecast("cache", 40, 100, points, time).days).toBeNull();
    expect(forecast("cache", 1, 200, points, time).dailyGiB).toBeNull();
    await resumed.retire();
    expect(resumed.view().received).toBeUndefined();
  });
  it("holds SMART incidents across missing attributes, sleeping drives and lost telemetry", async () => {
    const { monitor } = fixture();
    const tracker = new IncidentTracker();
    const check = (at: number) => {
      const reading = monitor.read(report(), undefined, undefined, at);
      return tracker.sample(reading.findings, reading.report);
    };
    const disk = { kind: "smart", name: "data1", passed: true, celsius: 40 } as const;
    await monitor.accept({ checks: [{ ...disk, pending: 2 }], unavailable: [] }, time);
    expect(check(time).raised[0]?.severity).toBe("critical");
    await monitor.accept({ checks: [disk], unavailable: [] }, time + 5000);
    expect(check(time + 5000).resolved).toHaveLength(0);
    await monitor.accept({ checks: [], unavailable: ["data1"] }, time + 10000);
    expect(check(time + 10000).resolved).toHaveLength(0);
    expect(check(time + 200000).resolved).toHaveLength(0);
    await monitor.accept({ checks: [{ ...disk, pending: 0 }], unavailable: [] }, time + 210000);
    expect(check(time + 210000).resolved.map((r) => r.code)).toContain("smart");
  });
  it("flags failed endpoints, old backups, hot disks, packet loss and critical volumes", async () => {
    const { monitor } = fixture();
    await monitor.accept(
      {
        checks: [
          ...endpoint(false).checks,
          { kind: "backup", name: "db", ok: true, verified: false, ageHours: 40 },
          { kind: "smart", name: "disk", celsius: 65, passed: true },
          { kind: "ping", name: "gateway", loss: 25, ms: 20 },
          { kind: "volume", name: "pool", totalGiB: 100, freeGiB: 2 },
        ],
        unavailable: [],
      },
      time,
    );
    const codes = monitor.read(report(), undefined, undefined, time).findings.map((f) => f.code);
    expect(codes.sort()).toEqual(["backup", "endpoint", "network", "temperature", "volume"]);
    expect(
      monitor.read(report(), undefined, undefined, time + 180000).findings.map((f) => f.code),
    ).toEqual(["collector"]);
  });
  it("requires a fresh post-action endpoint and two reports from the same workload", async () => {
    const { monitor, logs, create } = fixture();
    await monitor.accept(endpoint(true), time - 5000);
    await monitor.verify("id", "app", "restart", time);
    const resumed = create();
    await resumed.init();
    const verify = async (at: number) =>
      resumed.verifyReading(resumed.read(report(), undefined, undefined, at), at);
    await verify(time + 10000);
    await verify(time + 20000);
    expect(logs.verdict).not.toHaveBeenCalled();
    await resumed.accept(endpoint(true), time + 25000);
    await verify(time + 30000);
    await verify(time + 30100);
    expect(logs.verdict).not.toHaveBeenCalled();
    await verify(time + 40000);
    expect(logs.verdict).toHaveBeenCalledWith(
      "tower",
      "id",
      expect.stringContaining("successful post-change endpoint"),
    );
    await resumed.verify("id2", "app", "update", time + 45000, "new:1");
    await resumed.accept(endpoint(true), time + 50000);
    await verify(time + 55000);
    await verify(time + 65000);
    await resumed.verifyReading(undefined, time + 350000);
    expect(logs.verdict).toHaveBeenLastCalledWith(
      "tower",
      "id2",
      expect.stringContaining("Unconfirmed"),
    );
  });
  it("sends at most one weekly report on Monday UTC, even after restart", async () => {
    const { monitor, create } = fixture();
    const send = vi.fn(async (_text: string) => true);
    await monitor.weekly(send, time - 3600000);
    expect(send).not.toHaveBeenCalled();
    await Promise.all([monitor.weekly(send, time), monitor.weekly(send, time)]);
    const resumed = create();
    await resumed.init();
    await resumed.weekly(send, time + 5000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toContain("Weekly statistics");
  });
});

import { describe, expect, it } from "vitest";
import { backupDownloadUrl, formatBytes, hourLabel, nightlyHere } from "./backups.js";

describe("backups helpers", () => {
  it("formats sizes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 ** 3)).toBe("5.0 GB");
  });
  it("encodes download names", () => {
    expect(backupDownloadUrl("a b.tar.gz")).toBe("/api/backups/a%20b.tar.gz");
  });
  it("shows a nightly time saved in another zone as it reads here", () => {
    const winter = new Date("2026-12-24T12:00:00Z");
    const saved = { hour: 3, timezone: "UTC" };
    expect(nightlyHere(saved, "America/Chicago", winter)).toEqual({ hour: 21, minute: 0 });
    expect(nightlyHere(saved, "Asia/Kolkata", winter)).toEqual({ hour: 8, minute: 30 });
    expect(nightlyHere({ hour: 2, timezone: "Asia/Tokyo" }, "Asia/Tokyo", winter)).toEqual({
      hour: 2,
      minute: 0,
    });
    expect(hourLabel(15)).toMatch(/3:00|15:00/);
  });
});

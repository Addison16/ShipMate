import { describe, expect, it } from "vitest";
import { dayStart } from "./zone.js";

const start = (date: string, zone?: string) => {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  return dayStart(y, m - 1, d, zone)
    .toISOString()
    .slice(0, 16);
};

describe("dayStart", () => {
  it("is midnight in the zone, on both sides of a clock change", () => {
    expect(start("2025-03-09")).toBe("2025-03-09T00:00");
    expect(start("2025-03-09", "America/Chicago")).toBe("2025-03-09T06:00");
    expect(start("2025-03-10", "America/Chicago")).toBe("2025-03-10T05:00");
    expect(start("2025-11-02", "America/Chicago")).toBe("2025-11-02T05:00");
    expect(start("2025-11-03", "America/Chicago")).toBe("2025-11-03T06:00");
    expect(start("2025-06-01", "Pacific/Kiritimati")).toBe("2025-05-31T10:00");
    expect(start("2025-06-01", "Pacific/Pago_Pago")).toBe("2025-06-01T11:00");
  });

  it("handles clocks that change at midnight", () => {
    // Midnight is skipped: the day begins at 1 AM.
    expect(start("2025-03-09", "America/Havana")).toBe("2025-03-09T05:00");
    expect(start("2025-03-10", "America/Havana")).toBe("2025-03-10T04:00");
    // Midnight happens twice: the first one counts.
    expect(start("2025-11-02", "America/Havana")).toBe("2025-11-02T04:00");
    expect(start("2025-11-03", "America/Havana")).toBe("2025-11-03T05:00");
  });
});

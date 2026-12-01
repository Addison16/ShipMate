import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isConnectionError, recordCrash, startRun, stopRun } from "./lifecycle.js";

describe("how the last run ended", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "shipmate-life-"));

  it("is unknown on a first start, clean after a stop, and unexpected after a crash", () => {
    const d = dir();
    expect(startRun(d)).toEqual({ kind: "unknown" });
    stopRun(d);
    expect(startRun(d)).toEqual({ kind: "clean" });
    // Killed from outside (out of memory): no stop and no error recorded.
    expect(startRun(d)).toEqual({ kind: "unexpected" });
    recordCrash(d, new Error("boom"));
    expect(startRun(d)).toMatchObject({
      kind: "unexpected",
      detail: expect.stringContaining("boom"),
    });
    // The error is only told once.
    stopRun(d, "restored");
    expect(startRun(d)).toEqual({ kind: "restored" });
  });

  it("knows a closed connection from a real error", () => {
    expect(isConnectionError(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }))).toBe(
      true,
    );
    expect(isConnectionError(new TypeError("x is undefined"))).toBe(false);
    expect(isConnectionError(null)).toBe(false);
  });
});

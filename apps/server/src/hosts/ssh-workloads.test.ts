import { describe, expect, it } from "vitest";
import type { Report } from "./policy.js";
import { checkSelection, discovery, prepareAdditions } from "./ssh-workloads.js";

const owner = { userId: "owner", session: "session" };
const host = { id: "tower", revision: "first", watched: ["saved"] };
const report: Report = {
  platform: "docker",
  version: "28.0.0",
  policy: "a".repeat(64),
  targets: [{ name: "existing", state: "running", identity: "f".repeat(64) }],
  images: [],
  diagnostics: false,
  changes: true,
  sshHostMode: "terminal",
};
const data = {
  containers: ["existing", "extra", "saved"],
  workloads: { canManage: true, logs: false, configured: 78 },
};
const original = discovery(owner, host, report, data);
const selected = { mode: "manage" as const, names: ["saved", "extra"], binding: original.binding };

describe("saving discovered Docker workloads", () => {
  it("adds only new names and preserves monitoring unless explicitly promoted", () => {
    const all = prepareAdditions(original, report, [], { mode: "monitor", all: true });
    expect(all.additions).toEqual(["extra"]);
    expect(all.selection.names).toEqual(["saved", "extra"]);
    const promoted = prepareAdditions(original, report, ["extra"], { mode: "manage", all: true });
    expect(promoted.additions).toEqual(["saved"]);
    expect(promoted.impact).toContain("extra");
    for (const pick of [
      {},
      { names: ["saved"], all: true as const },
      { names: ["missing"] },
      { names: ["extra"] },
    ]) {
      expect(() =>
        prepareAdditions(original, report, ["extra"], { mode: "manage", ...pick }),
      ).toThrow();
    }
  });
  it("rejects changed pairings, sessions and inventories but ignores discovery order", () => {
    for (const next of [
      discovery({ ...owner, session: "different" }, host, report, data),
      discovery(owner, { ...host, id: "other" }, report, data),
      discovery(owner, { ...host, revision: "changed" }, report, data),
      discovery(owner, host, { ...report, policy: "b".repeat(64) }, data),
      discovery(owner, host, report, { ...data, containers: ["existing", "saved"] }),
      discovery(owner, host, report, { ...data, workloads: { ...data.workloads, logs: true } }),
    ])
      expect(() => checkSelection(next, selected, report)).toThrow(/changed/);
    const reordered = discovery(owner, host, report, {
      ...data,
      containers: [...data.containers].reverse(),
    });
    expect(() => checkSelection(reordered, selected, report)).not.toThrow();
  });
  it("counts configured but missing names and counts a promoted name only once", () => {
    expect(() => checkSelection(original, selected, report)).not.toThrow();
    const full = discovery(owner, host, report, {
      ...data,
      workloads: { ...data.workloads, configured: 79 },
    });
    expect(() => checkSelection(full, { ...selected, binding: full.binding }, report)).toThrow(
      /80/,
    );
    expect(() =>
      checkSelection(
        full,
        { ...selected, binding: full.binding, mode: "monitor", names: [] },
        report,
      ),
    ).not.toThrow();
  });
  it("requires both local action permission and the updated connector for managed saves", () => {
    expect(discovery(owner, host, report, { containers: data.containers }).canManage).toBe(false);
    expect(discovery(owner, host, { ...report, changes: false }, data).canManage).toBe(false);
    expect(discovery(owner, host, { ...report, sshHostMode: "checks" }, data).canManage).toBe(
      false,
    );
    expect(() =>
      checkSelection(
        original,
        { ...selected, mode: "monitor", names: ["saved"] },
        { ...report, targets: [{ name: "saved", state: "running", identity: "e".repeat(64) }] },
      ),
    ).toThrow(/changed/);
  });
});

import { describe, expect, it } from "vitest";
import { mayReload } from "./lazy-page.js";

function store() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

describe("mayReload", () => {
  it("allows one reload a minute, so a missing page file cannot loop", () => {
    const s = store();
    expect(mayReload(s, 1_000_000)).toBe(true);
    expect(mayReload(s, 1_010_000)).toBe(false);
    expect(mayReload(s, 1_070_000)).toBe(true);
  });

  it("never reloads when the browser blocks storage", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {},
    };
    expect(mayReload(blocked)).toBe(false);
  });
});

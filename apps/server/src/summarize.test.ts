import { safeListener } from "@shipmate/crew";
import { describe, expect, it, vi } from "vitest";
import { summarize } from "./summarize.js";

describe("tool summaries", () => {
  it("handles every shape of content without throwing", () => {
    expect(summarize({ file_path: "/a.txt", content: "hello\nworld" })).toBe("file_path: /a.txt");
    expect(summarize({ content: [{ type: "text", text: "ok" }] })).toBe("ok");
    expect(summarize({ content: "just text" })).toBe("just text");
    expect(summarize({ content: 123 })).toBe("content: 123");
    expect(summarize({ content: null })).toBe("");
    expect(summarize({ content: [null, { type: "text", text: 5 }] })).toBe("");
    expect(summarize({ path: "b.md", lines: 3 })).toBe("path: b.md, lines: 3");
    expect(summarize("x".repeat(200))).toHaveLength(140);
  });

  it("a broken CLI event listener loses the event instead of throwing into the stream", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const emit = safeListener<number>(() => {
      throw new TypeError("content?.find is not a function");
    });
    expect(() => emit(1)).not.toThrow();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

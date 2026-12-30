import { safeListener } from "@shipmate/crew";
import { describe, expect, it, vi } from "vitest";
import { failureReason, summarize } from "./summarize.js";

describe("tool summaries", () => {
  it.each([
    ["read", "ENOENT: no such file or directory", "File not found"],
    ["read", "EACCES: permission denied", "Permission denied"],
    ["Read", "EISDIR: illegal operation on a directory", "directory"],
    ["read", "Offset 342 is beyond end of file (41 lines total)", "past the end"],
    ["read", "Repeated file read blocked.", "repeated call"],
    ["read", "Only files inside /private-folder are available.", "allowed folders"],
    ["read", "No more tool calls this turn.", "tool limit"],
    [
      "grep",
      "Only pending edits and verification of saved changes remain available.",
      "lookup limit",
    ],
    [
      "mcp__browser__browser_evaluate",
      "MCP request timed out after 60000ms",
      "shorter observations",
    ],
    ["mcp__other__tool", "MCP request timed out after 60000ms", "tool timed out"],
    ["read", "The person declined this action.", "not approved"],
    ["bash", "Bash found an unmatched quote.", "unmatched quote"],
    ["bash", "This shell has no rg.", "Ripgrep"],
    ["mcp__browser__browser_click", "Click failed because e231 was missing.", "snapshot"],
    [
      "mcp__browser__browser_navigate",
      "Navigation blocked. Check the previous error.",
      "access restrictions",
    ],
    ["mcp__browser__browser_navigate", "Preview already opening.", "already opening"],
    [
      "mcp__browser__browser_navigate",
      "### Error Error: browserBackend.callTool: net::ERR_CONNECTION_REFUSED at http://localhost/",
      "could not connect",
    ],
    [
      "mcp__browser__browser_navigate",
      "Preview retry blocked. Check the local server.",
      "stopped repeated visits",
    ],
    ["mcp__browser__browser_evaluate", "getCamera is not a function", "method"],
    ["other", "unexpected private output", "does not save"],
  ])("classifies %s errors without copying the text to history", (name, message, expected) => {
    const reason = failureReason(name, `${message} /private-folder token=private-key`);
    expect(reason).toContain(expected);
    expect(reason).not.toMatch(/private|token=|e231|getCamera|342/);
  });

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

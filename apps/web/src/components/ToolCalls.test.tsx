import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ToolChip } from "../lib/timeline.js";
import { toolCallSummary, toolRow } from "../lib/tool-calls.js";
import { ToolCalls } from "./ToolCalls.js";

function call(name: string, overrides: Partial<ToolChip> = {}): ToolChip {
  return { id: name, name, summary: "example input", running: false, isError: false, ...overrides };
}

describe("chat tool calls", () => {
  it("hides every row by default, including the newest calls, active calls and plans", () => {
    const tools = [
      call("app_team"),
      call("app_research"),
      call("app_notes"),
      call("bash", { isError: true }),
      call("read", { running: true }),
    ];
    for (const group of [tools, [call("bash")]]) {
      const html = renderToStaticMarkup(<ToolCalls tools={group} />);
      expect(html.match(/<button /g)).toHaveLength(1);
      expect(html).toContain('aria-expanded="false"');
      expect(html).not.toContain("example input");
      expect(html).not.toContain("<li ");
    }
    const html = renderToStaticMarkup(<ToolCalls tools={tools} />);
    expect(html).toContain("1 running");
    expect(html).toContain("1 failed");
  });

  it("can omit the entire control, including for an active call", () => {
    expect(renderToStaticMarkup(<ToolCalls tools={[]} />)).toBe("");
    const tools = [call("server_ssh", { running: true })];
    expect(renderToStaticMarkup(<ToolCalls tools={tools} display="hidden" />)).toBe("");
  });

  it("groups aliases, pluralizes, and keeps pending or failed calls out of completed counts", () => {
    expect(
      toolCallSummary([
        call("bash"),
        call("Bash"),
        call("mcp__shipmate__search_web"),
        call("web_search"),
        call("read"),
        call("app_check"),
        call("read", { running: true }),
        call("edit", { isError: true }),
      ]),
    ).toEqual({
      text: "Ran 2 commands, searched the web 2 times, read 1 file, 1 other call",
      running: 1,
      failed: 1,
    });
    expect(toolCallSummary([call("mcp_shipmate_bash")]).text).toBe("Ran 1 command");
    expect(toolCallSummary([call("WebSearch")]).text).toBe("Searched the web once");
    expect(toolCallSummary([call("new_tool")]).text).toBe("1 tool call");
    expect(toolRow(call("mcp__drive__list_files")).label).toBe("List files");
  });

  it("renders all rows in order, with separate disclosures and escaped input previews", () => {
    const tools = [
      call("app_team"),
      call("bash", { preview: "<cmd>", summary: "example output" }),
      call("web_search"),
      call("read"),
      call("app_notes"),
    ];
    const html = renderToStaticMarkup(<ToolCalls tools={tools} display="expanded" />);
    expect(html).toContain('aria-expanded="true"');
    expect(html.match(/<li /g)).toHaveLength(tools.length);
    expect(html).toMatch(
      /App agents.*Ran command.*&lt;cmd&gt;.*Searched the web.*Read file.*Design notes/,
    );
    expect(html).not.toContain("example output");
    const controls = Array.from(html.matchAll(/aria-controls="([^"]+)"/g), ([, id]) => id);
    expect(new Set(controls).size).toBe(tools.length + 1);
    for (const id of controls) expect(html).toContain(`id="${id}"`);
  });
});

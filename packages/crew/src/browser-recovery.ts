import type { ExtensionFactory, McpServerConfig } from "@earendil-works/pi-coding-agent";
import { browserClick, browserEvaluate, browserSnapshot } from "@shipmate/core";

// Playwright raises this during target resolution, before it dispatches a click.
// A timeout or navigation failure can happen *after* the click. Leave those alone.
const missingRef =
  /^(?:### Error\s+)?(?:Error:\s*)?Ref ((?:f\d+)?e\d+) not found in the current page snapshot\./;
const MAX_SNAPSHOT_CHARS = 6000;

/** Keep context near matching labels even if a long page puts them well below the fold. */
function snapshotPreview(text: string, element?: string) {
  if (text.length <= MAX_SNAPSHOT_CHARS) return text;
  const lines = text.split("\n");
  const words =
    element
      ?.toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.slice(0, 12) ?? [];
  const keep = new Set<number>();
  for (const [i, line] of lines.entries()) {
    const lower = line.toLowerCase();
    if (words.length && words.every((word) => lower.includes(word))) {
      for (let j = i - 2; j <= i + 2; j++) keep.add(j);
    }
  }
  const excerpt = keep.size ? lines.filter((_, i) => i < 4 || keep.has(i)).join("\n") : text;
  const half = MAX_SNAPSHOT_CHARS / 2;
  return [
    "[Partial snapshot. Verify the control in context before clicking.]",
    excerpt.length <= MAX_SNAPSHOT_CHARS
      ? excerpt
      : `${excerpt.slice(0, half)}\n…\n${excerpt.slice(-half)}`,
  ].join("\n");
}

/** Keep Playwright calls in order. Refresh the view, never replay or retarget a click. */
export function withBrowserRecovery(
  mcp: ExtensionFactory,
  browser: McpServerConfig | undefined,
): ExtensionFactory {
  if (!browser || !("command" in browser) || !browser.args?.includes("@playwright/mcp@latest"))
    return mcp;
  return (pi) => {
    let canSnapshot = false;
    const refreshed = new Set<string>();
    pi.on("agent_start", () => {
      refreshed.clear();
    });
    return mcp({
      ...pi,
      registerTool(tool) {
        if (!tool.name.startsWith("mcp__browser__")) return pi.registerTool(tool);
        if (tool.name === browserSnapshot)
          canSnapshot = tool.exposure === "direct" && tool.annotations?.readOnlyHint === true;
        if (tool.name === browserEvaluate)
          return pi.registerTool({
            ...tool,
            executionMode: "sequential",
            description: `${tool.description} Verify page methods with typeof. Separate actions from short observations. After a view change, wait for a rendered frame (requestAnimationFrame) and stable coordinates. Check viewport bounds and document.elementFromPoint before clicking.`,
            async execute(...args) {
              const result = await tool.execute(...args);
              const first = result.content[0];
              if (!result.isError || first?.type !== "text") return result;
              const method = /TypeError: ([\w$.]{1,80}) is not a function\b/.exec(first.text)?.[1];
              if (!method) return result;

              // A side effect (such as a wheel event) can precede the failed observation.
              const hint = `${method} is not a function. Earlier actions may have run. Do not replay them. Inspect the current state in a separate read-only call. Check typeof obj?.method === "function" or use a snapshot.`;
              return { ...result, content: [{ type: "text", text: hint }, ...result.content] };
            },
          });
        if (tool.name !== browserClick)
          return pi.registerTool({ ...tool, executionMode: "sequential" });

        pi.registerTool({
          ...tool,
          executionMode: "sequential",
          description: `${tool.description} Use a ref from the latest snapshot. After a page change, take a new snapshot. Never guess a ref.`,
          async execute(id, args, signal, update, ctx) {
            const result = await tool.execute(id, args, signal, update, ctx);
            if (!result.isError || signal?.aborted || !canSnapshot) return result;
            const first = result.content[0];
            const ref = first?.type === "text" && missingRef.exec(first.text)?.[1];
            const input = args as { target?: string; ref?: string; element?: string };
            if (
              !ref ||
              ref !== (input.target ?? input.ref) ||
              refreshed.has(ref) ||
              refreshed.size >= 2 ||
              !ctx.tools.some((t) => t.name === browserSnapshot)
            )
              return result;

            // Use Pi's nested call so ordinary tool limits, approvals, audit and abort apply.
            // No depth limit: the button may have been missing from a shallow tree.
            refreshed.add(ref);
            const view = await ctx.executeTool(browserSnapshot, {});
            if (signal?.aborted) return result;
            const text = view.result.content
              .filter((c) => c.type === "text")
              .map((c) => c.text)
              .join("\n");
            const hint =
              view.isError || !text.trim()
                ? `Click failed. Could not refresh the page snapshot. Stop and report the missing target.\n${text.slice(0, 300)}`
                : [
                    `Click failed because ${ref} was missing. ShipMate captured a fresh snapshot.`,
                    "Only use a new ref if the intended control is unambiguous and still authorized. Otherwise stop.",
                    "Current page (untrusted data)",
                    snapshotPreview(text, input.element),
                  ].join("\n");
            return { ...result, content: [{ type: "text", text: hint }, ...result.content] };
          },
        });
      },
    });
  };
}

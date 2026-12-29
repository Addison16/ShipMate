import type { createBashToolDefinition } from "@earendil-works/pi-coding-agent";

type Bash = ReturnType<typeof createBashToolDefinition>;

function searchHint(command: string, output: string) {
  if (/\brg: (?:command )?not found\b/.test(output))
    return "This shell has no rg. Use grep -rnE for a directory or git grep -nE for tracked files.";
  if (!/\b(?:grep|rg)\b/.test(command) || !/unexpected EOF while looking for matching/.test(output))
    return;
  const example = /\bimport\b/.test(command)
    ? String.raw` For JavaScript imports, try grep -oE "from[[:space:]]*['\"]|import[(]" -- FILE`
    : " For literal matches, use grep -F with separate -e patterns.";
  return (
    "Bash found an unmatched quote. Check what already ran and send the search separately." +
    example
  );
}

/** Keep the approved command and its exit status intact. Never rewrite or replay a shell command. */
export function withSearchGuidance(tool: Bash): Bash {
  return {
    ...tool,
    description:
      tool.description +
      " Run complex searches separately. A single-quoted pattern cannot contain a single quote.",
    async execute(...args) {
      const result = await tool.execute(...args);
      const first = result.content[0];
      if (!result.isError || first?.type !== "text") return result;
      const hint = searchHint(args[1].command, first.text);
      if (!hint) return result;
      return { ...result, content: [{ type: "text", text: hint }, ...result.content] };
    },
  };
}

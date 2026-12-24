import type { IconName } from "../components/icons.js";
import { toolWords } from "./reply-activity.js";
import type { ToolChip } from "./timeline.js";

const labels = new Map([
  ["local_plan", "Plan"],
  ["app_research", "Research plan"],
  ["app_notes", "Design notes"],
  ["app_team", "App agents"],
  ["app_base", "Base app"],
  ["app_feature", "Feature agent"],
  ["app_check", "App check"],
  ["app_repair", "Repair"],
  ["publish_app", "App build"],
  ["expand_tools", "More tools"],
  ["answer_review", "Review"],
  ["answer_correction", "Revision"],
  ["server_ssh", "Server SSH"],
  ["grep", "Search files"],
  ["glob", "Find files"],
  ["ls", "List files"],
]);

const kinds = {
  command: {
    icon: "terminal",
    action: "Run command",
    done: "Ran command",
    count: (n: number) => `ran ${n} command${n === 1 ? "" : "s"}`,
  },
  search: {
    icon: "globe",
    action: "Search the web",
    done: "Searched the web",
    count: (n: number) => `searched the web ${n === 1 ? "once" : `${n} times`}`,
  },
  page: {
    icon: "globe",
    action: "Read web page",
    done: "Read web page",
    count: (n: number) => `read ${n} web page${n === 1 ? "" : "s"}`,
  },
  read: {
    icon: "document",
    action: "Read file",
    done: "Read file",
    count: (n: number) => `read ${n} file${n === 1 ? "" : "s"}`,
  },
  edit: {
    icon: "pencil",
    action: "Edit file",
    done: "Edited file",
    count: (n: number) => `edited ${n} file${n === 1 ? "" : "s"}`,
  },
  write: {
    icon: "pencil",
    action: "Write file",
    done: "Wrote file",
    count: (n: number) => `wrote ${n} file${n === 1 ? "" : "s"}`,
  },
} as const;

const aliases = new Map<string, keyof typeof kinds>([
  ["bash", "command"],
  ["run_command", "command"],
  ["exec_command", "command"],
  ["shell", "command"],
  ["search_web", "search"],
  ["web_search", "search"],
  ["websearch", "search"],
  ["read_web_page", "page"],
  ["web_fetch", "page"],
  ["webfetch", "page"],
  ["read", "read"],
  ["read_file", "read"],
  ["edit", "edit"],
  ["edit_file", "edit"],
  ["write", "write"],
  ["write_file", "write"],
]);

function key(name: string) {
  return name
    .toLowerCase()
    .replace(/^mcp(?:__.+?__|_shipmate_)/, "")
    .replaceAll("-", "_");
}

export function toolRow(tool: ToolChip): { icon: IconName; label: string } {
  const name = key(tool.name);
  const kind = aliases.get(name);
  if (kind) {
    const { icon, action, done } = kinds[kind];
    return { icon, label: tool.running || tool.isError ? action : done };
  }
  const icon = name.startsWith("server_")
    ? "servers"
    : ["grep", "glob", "find", "search_files", "search_documents"].includes(name)
      ? "search"
      : "wrench";
  return { icon, label: labels.get(name) ?? toolWords(name) };
}

/** Only completed actions get past-tense descriptions. Never put arguments in the header. */
export function toolCallSummary(tools: ToolChip[]) {
  const counts = new Map<keyof typeof kinds, number>();
  let running = 0;
  let failed = 0;
  let other = 0;
  for (const tool of tools) {
    if (tool.running) running++;
    else if (tool.isError) failed++;
    else {
      const kind = aliases.get(key(tool.name));
      if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
      else other++;
    }
  }
  const parts = Array.from(counts, ([kind, count]) => kinds[kind].count(count));
  if (parts.length && other) parts.push(`${other} other call${other === 1 ? "" : "s"}`);
  const summary = parts.join(", ") || `${tools.length} tool call${tools.length === 1 ? "" : "s"}`;
  return { text: summary.charAt(0).toUpperCase() + summary.slice(1), running, failed };
}

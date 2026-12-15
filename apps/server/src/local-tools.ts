import { appBuildRequest } from "@shipmate/core";

/** A request projection, never a permission or registry change. */
const groups: [RegExp, string][] = [
  [
    /\b(codebase|refactor|implement|shell|repo|git|tests?|compile|build|debug|script|python|typescript|javascript|terminal|file|directory|bash)\b/i,
    "read write edit bash grep find ls",
  ],
  [
    /\b(remember|memor(?:y|ies)|forget|recall|save this)\b/i,
    "remember recall forget read_profiles",
  ],
  [
    /\b(shopping|lists?|groceries|chores|to-?do|due)\b/i,
    "show_lists read_list create_list add_to_list check_list_items remove_from_list due_soon",
  ],
  [/\b(weather|forecast|rain|snow)\b/i, "get_weather"],
  [
    /\b(theme|pet|picture|image|draw|paint|illustrate)\b/i,
    "theme_build_guide list_themes save_theme use_theme pet_guide make_pet set_pet make_picture",
  ],
  [
    /\b(agents?|crew|delegate|tasks?|schedule|remind|watch|settings|mcp|skills?|models|install|helper|publish|household|people)\b/i,
    "*",
  ],
];
const reference = "search_documents read_document list_documents read_web_page search_web";
const lookups = new Set([
  ...reference.split(" "),
  "read",
  "grep",
  "ls",
  "find",
  "recall",
  "get_weather",
  "server_status",
  "server_research",
  "expand_tools",
]);
export function toolsFor(request: string, research: boolean) {
  const tools = new Set(["ask_person", "expand_tools"]);
  if (appBuildRequest(request))
    for (const name of [
      "read",
      "write",
      "edit",
      "ls",
      "find",
      "grep",
      "bash",
      "publish_app",
      ...reference.split(" "),
    ])
      tools.add(name);
  for (const [matches, group] of groups) {
    if (!matches.test(request)) continue;
    if (group === "*") return;
    for (const name of group.split(" ")) tools.add(name);
  }
  if (research || tools.size === 2) for (const name of reference.split(" ")) tools.add(name);
  return tools;
}

/** At most two identical reads, one if the first failed. Never retry a write,
 * command, delegation or permission decision here. */
export class LocalTools {
  private expanded = false;
  private readonly seen = new Map<string, number>();
  private readonly pending = new Map<string, string>();
  private readonly failed = new Set<string>();
  private readonly selected: Set<string> | undefined;
  private stalls = 0;
  private reads = 0;
  recovery = "";
  constructor(
    request: string,
    research: boolean,
    private readonly supported = true,
  ) {
    this.selected = toolsFor(request, research);
  }
  expand() {
    this.expanded = true;
  }
  visible(name: string) {
    if (!this.supported || this.stalls >= 3 || this.reads >= 32) return false;
    // hostTools registers server_ssh only when this agent has a current grant.
    if (
      ["server_status", "server_research", "server_ssh", "server_plan", "server_apply"].includes(
        name,
      )
    )
      return true;
    if (name === "expand_tools") return !!this.selected && !this.expanded;
    return !this.selected || this.expanded || this.selected.has(name);
  }
  get stopped() {
    return this.stalls >= 4 || this.reads >= 32 || !this.supported;
  }
  before(id: string, name: string, input: Record<string, unknown>) {
    if (!this.supported || this.stalls >= 3 || this.reads >= 32) {
      this.stalls++;
      return {
        block: true as const,
        terminate: true,
        reason: "No more tool calls this turn. Report what could not be confirmed.",
      };
    }
    const read = lookups.has(name);
    const args = Object.entries(input)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]);
    const key = name + JSON.stringify(args);
    const attempts = this.seen.get(key) ?? 0;
    if (
      (read && (attempts >= 2 || [...this.pending.values()].includes(key))) ||
      this.failed.has(key)
    ) {
      this.stalls++;
      this.recovery =
        "Repeated call blocked. Use a different source, change the query or ask for missing details. Report any uncertainty.";
      return { block: true as const, reason: this.recovery };
    }
    if (read) {
      this.reads++;
      this.seen.set(key, attempts + 1);
    }
    this.pending.set(id, key);
  }
  result(id: string, failed: boolean) {
    const key = this.pending.get(id);
    if (!key) return;
    this.pending.delete(id);
    if (failed) {
      this.failed.add(key);
      this.recovery =
        "The tool call failed. Respect denials and user restrictions. For a lookup, try a different source or query. Do not repeat the call or claim success.";
    } else this.recovery = "";
  }
}

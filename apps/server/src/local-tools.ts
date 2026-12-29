import { normalize } from "node:path";
import {
  appBuildRequest,
  browserClick,
  browserNavigate,
  browserRequest,
  browserSnapshot,
} from "@shipmate/core";

const browser = [browserNavigate, browserSnapshot, "mcp__browser__browser_wait_for", browserClick];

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
    /\b(shopping|lists?|groceries|chores|to-?do|due)\b(?!\s+(?:mcp|models|agents|crew|tasks)\b)/i,
    "show_lists read_list create_list add_to_list check_list_items remove_from_list due_soon",
  ],
  [/\b(weather|forecast|rain|snow)\b/i, "get_weather"],
  [
    /\b(theme|pet|picture|image|draw|paint|illustrate)\b/i,
    "theme_build_guide list_themes save_theme use_theme pet_guide make_pet set_pet make_picture",
  ],
  [
    /\b(agents?|crew|settings|models|equip)\b/i,
    "list_crew list_models crew_settings edit_crew_member equip_crew_member recruit_crew_member approve_crew_member retire_crew_member",
  ],
  [/\b(delegate|tasks?|helper)\b/i, "list_crew delegate helper list_tasks check_task stop_task"],
  [/\b(schedule|remind|watch)\b/i, "create_watch"],
  [/\b(mcp|install|equip)\b/i, "list_mcp_catalog install_mcp_server equip_crew_member ask_captain"],
  [/\bskills?\b/i, "create_skill"],
  [/\bpublish\b/i, "publish_app"],
  [/\b(household|people)\b/i, "list_people read_profiles update_person update_household"],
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
  // A URL path like /install or /git shouldn't change the set of tools.
  const intent = request.replace(/https?:\/\/\S+/gi, " ");
  // A named tool still has to be registered for this crew member.
  for (const name of intent.match(/\bmcp__[\w-]+\b/g) ?? []) tools.add(name);
  const building = appBuildRequest(intent);
  if (!building && /\bclick\b/i.test(intent)) tools.add(browserClick);
  if (!building && /\bscreenshots?\b/i.test(intent))
    tools.add("mcp__browser__browser_take_screenshot");
  if (browserRequest.test(request) && !building) {
    for (const name of browser) tools.add(name);
    if (/\b(type|fill)\b/i.test(intent)) tools.add("mcp__browser__browser_type");
    // "Wait for JavaScript" on a website shouldn't offer a coding environment.
    if (!/\b(playwright|browser)\b/i.test(intent) || /\b(search|find|look up)\b/i.test(intent)) {
      tools.add("search_web");
      tools.add("read_web_page");
    }
    if (
      !/\b(?:repo|git|refactor|implement|compile|build|debug|tests|install|configure|equip|delegate)\b/i.test(
        intent,
      )
    )
      return tools;
  }
  if (building)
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
    if (!matches.test(intent)) continue;
    for (const name of group.split(" ")) tools.add(name);
  }
  if (research || tools.size === 2) for (const name of reference.split(" ")) tools.add(name);
  return tools;
}

/** At most two identical reads of an unchanged file, one if the first failed. Never retry a write,
 * command, delegation or permission decision here. */
export class LocalTools {
  private expanded = false;
  private readonly seen = new Map<string, number>();
  private readonly pending = new Map<string, { key: string; changes?: string }>();
  private readonly revisions = new Map<string, number>();
  private readonly failed = new Set<string>();
  private readonly selected: Set<string>;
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
  /** A correction may call for different tools. Retain the turn's limits and failure history. */
  include(request: string) {
    for (const name of toolsFor(request, false)) this.selected.add(name);
  }
  expand() {
    this.expanded = true;
  }
  offerBrowser() {
    for (const name of browser) this.selected.add(name);
  }
  visible(name: string) {
    if (!this.supported || this.stalls >= 3 || this.reads >= 32) return false;
    // Keep the two basic actions discoverable even on terse follow-ups. Only tools
    // already registered for this agent reach this filter.
    if (name === browserNavigate || name === browserSnapshot) return true;
    // hostTools registers server_ssh only when this agent has a current grant.
    if (
      ["server_status", "server_research", "server_ssh", "server_plan", "server_apply"].includes(
        name,
      )
    )
      return true;
    if (name === "expand_tools") return !this.expanded;
    return this.expanded || this.selected.has(name);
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
    // Once browsing starts, the next step can use page controls without expanding everything.
    if (name === browserNavigate || name === browserSnapshot) this.offerBrowser();
    const read = lookups.has(name);
    // Rewording the description does not make a failed click target new.
    const args = Object.entries(input)
      .filter(([k]) => name !== browserClick || k !== "element")
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]);
    // A successful write or edit makes an earlier read stale. Keep the global budget,
    // prior failures on other files, and approval checks for each subsequent call.
    const path = typeof input.path === "string" && input.path ? normalize(input.path) : undefined;
    const revision = name === "read" && path ? (this.revisions.get(path) ?? 0) : 0;
    const key = name + JSON.stringify([revision, args]);
    const attempts = this.seen.get(key) ?? 0;
    if (
      (read && (attempts >= 2 || [...this.pending.values()].some((call) => call.key === key))) ||
      this.failed.has(key)
    ) {
      this.stalls++;
      this.recovery =
        name === "read"
          ? "Repeated file read blocked. Reuse the last result or check the path and line range. Respect access restrictions."
          : "Repeated call blocked. Use a different source, change the query or ask for missing details. Report any uncertainty.";
      return { block: true as const, reason: this.recovery };
    }
    if (read) {
      this.reads++;
      this.seen.set(key, attempts + 1);
    }
    this.pending.set(id, {
      key,
      ...(path && (name === "write" || name === "edit") ? { changes: path } : {}),
    });
  }
  result(id: string, failed: boolean, readReason?: string) {
    const call = this.pending.get(id);
    if (!call) return;
    this.pending.delete(id);
    if (failed) {
      this.failed.add(call.key);
      this.recovery =
        readReason ??
        "The tool call failed. Respect denials and user restrictions. For a lookup, try a different source or query. Do not repeat the call or claim success.";
    } else {
      if (call.changes)
        this.revisions.set(call.changes, (this.revisions.get(call.changes) ?? 0) + 1);
      this.recovery = "";
    }
  }
}

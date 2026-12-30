import { createHash } from "node:crypto";
import { normalize } from "node:path";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import {
  appBuildRequest,
  browserClick,
  browserEvaluate,
  browserNavigate,
  browserRequest,
  browserSnapshot,
  DEFAULT_LOCAL_LOOKUP_MODE,
  LOCAL_LOOKUP_LIMITS,
  type LocalLookupMode,
} from "@shipmate/core";
import { browserRequestTimeout, failureReason, navigationConnectionError } from "./summarize.js";

const browserWait = "mcp__browser__browser_wait_for";
const browser = [browserNavigate, browserSnapshot, browserWait, browserClick];
const MAX_BLOCKS = 3;
const MAX_NO_PROGRESS = 6;
const RECENT_RESULTS = 12;
const FINISH_CALLS = 8;
const verification = new Set([
  "bash",
  ...browser,
  browserEvaluate,
  "mcp__browser__browser_take_screenshot",
  "publish_app",
]);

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

/** A stopped preview server affects every path and cache-busting query on its port. */
function previewOrigin(input: unknown) {
  if (typeof input !== "string") return;
  const url = URL.parse(input);
  if (
    url &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    !url.username &&
    !url.password &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  )
    return url.origin;
}

interface PendingCall {
  name: string;
  action: string;
  key: string;
  finishing: boolean;
  changes?: string;
  preview?: string;
}

type Output = ToolResultMessage["content"] | string;

/** Compare the whole result, including images, without keeping a copy of tool output. */
function observation(action: string, output: Output) {
  const hash = createHash("sha256").update(action);
  if (typeof output === "string") hash.update(output);
  else
    for (const part of output) {
      const value = part.type === "text" ? part.text : part.data;
      hash.update(`${part.type}:${value.length}:`).update(value);
    }
  return hash.digest("base64url");
}

/** At most two identical reads of an unchanged file, one if the first failed. Never replay
 * a tool automatically. Each new request still goes through the normal approval checks. */
export class LocalTools {
  private expanded = false;
  private readonly seen = new Map<string, number>();
  private readonly pending = new Map<string, PendingCall>();
  private readonly revisions = new Map<string, number>();
  private readonly failed = new Set<string>();
  private readonly disconnected = new Map<string, { failures: number; revision: number }>();
  private previewRevision = 0;
  private readonly selected: Set<string>;
  private readonly lookupLimit: number | null;
  private readonly recent: string[] = [];
  private readonly repeated = new Set<string>();
  private blocks = 0;
  private noProgress = 0;
  private reads = 0;
  private fileWork = false;
  private finishRemaining = FINISH_CALLS;
  private readonly finalFiles = new Set<string>();
  recovery = "";
  constructor(
    request: string,
    research: boolean,
    private readonly supported = true,
    mode: LocalLookupMode = DEFAULT_LOCAL_LOOKUP_MODE,
  ) {
    this.lookupLimit = LOCAL_LOOKUP_LIMITS[mode];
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
  get loopDetected() {
    return this.blocks >= MAX_BLOCKS || this.noProgress >= MAX_NO_PROGRESS;
  }
  get limited() {
    return this.loopDetected || (this.lookupLimit !== null && this.reads >= this.lookupLimit);
  }
  private get coding() {
    return this.selected.has("edit") || (this.expanded && this.fileWork);
  }
  get stopped() {
    return (
      !this.supported ||
      (this.limited && (!this.coding || this.finishRemaining === 0 || this.blocks > MAX_BLOCKS))
    );
  }
  get budgetHint() {
    if (!this.supported) return "";
    const reason = this.loopDetected ? "Repeated calls made no progress. " : "";
    if (this.stopped)
      return `${reason}Stop using tools. Report which changes and checks actually completed.`;
    if (this.limited)
      return `${reason}Lookups ended. ${this.finishRemaining} finishing call${this.finishRemaining === 1 ? "" : "s"} left. Finish requested edits and verify saved changes. Only reread files changed during these calls. Report unfinished steps. Do not repeat failed actions.`;
    if (this.blocks === MAX_BLOCKS - 1)
      return "One more blocked call will end lookups. Reuse available results and finish any requested edits.";
    if (this.noProgress >= MAX_NO_PROGRESS - 2)
      return "Recent calls made no progress. Change approach, finish pending edits or report what is missing.";
    if (this.coding && this.lookupLimit !== null && this.reads >= this.lookupLimit - 4) {
      const left = this.lookupLimit - this.reads;
      return `${left} lookup${left === 1 ? "" : "s"} left. Avoid repeated calls. Save pending edits now and verify the result.`;
    }
    return "";
  }
  visible(name: string) {
    if (this.stopped) return false;
    // Narrow the existing tool selection. A lookup loop cannot spend the reserve on
    // commands or browser actions without first saving a change.
    if (this.limited && name !== "edit" && name !== "write") {
      if (name === "read") return this.finalFiles.size > 0;
      if (!this.revisions.size || !verification.has(name)) return false;
    }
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
  private block(reason: string, terminate = false) {
    this.blocks++;
    this.noProgress++;
    this.recovery = reason;
    return { block: true as const, reason, terminate };
  }
  before(id: string, name: string, input: Record<string, unknown>) {
    const path = typeof input.path === "string" && input.path ? normalize(input.path) : undefined;
    if (this.stopped)
      return this.block("No more tool calls this turn. Report what could not be confirmed.", true);
    const finishing = this.limited;
    if (finishing) {
      // Charge at dispatch, including denials and parallel requests. Neither an edit
      // nor a steering message replenishes this turn's allowance.
      const allowed =
        this.visible(name) && (name !== "read" || (path && this.finalFiles.has(path)));
      this.finishRemaining--;
      if (!allowed)
        return this.block(
          "Only pending edits and verification of saved changes remain available.",
          true,
        );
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
    const revision = name === "read" && path ? (this.revisions.get(path) ?? 0) : 0;
    const action = createHash("sha256")
      .update(JSON.stringify([name, args]))
      .digest("base64url");
    const key = `${action}:${revision}`;
    if (this.loopDetected && this.repeated.has(action))
      return this.block(
        "Repeated call blocked. This action returned the same result without progress.",
        true,
      );
    const attempts = this.seen.get(key) ?? 0;
    const preview = name === browserNavigate ? previewOrigin(input.url) : undefined;
    const retry = preview ? this.disconnected.get(preview) : undefined;
    if (preview && [...this.pending.values()].some((call) => call.preview === preview))
      return this.block("Preview already opening. Wait for the current visit to finish.");
    if (name === browserNavigate && this.failed.has(key))
      return this.block(
        "Navigation blocked. Check the previous browser error. Respect access restrictions and inspect a snapshot if permitted.",
      );
    // One retry for a slow startup. A final attempt requires intervening work, such as
    // an edit or a successful server check. Changing the query never resets this limit.
    if (retry && retry.failures >= 3)
      return this.block(
        "Preview retry blocked. Stop visiting this server for this reply and report that the preview was unreachable.",
      );
    if (retry?.failures === 2 && retry.revision === this.previewRevision)
      return this.block(
        "Preview retry blocked. Wait for the server or fix the preview before trying again. Changing the URL query will not help.",
      );
    if (
      (read && (attempts >= 2 || [...this.pending.values()].some((call) => call.key === key))) ||
      this.failed.has(key)
    ) {
      return this.block(
        name === "read"
          ? "Repeated file read blocked. Reuse the last result or check the path and line range. Respect access restrictions."
          : "Repeated call blocked. Use a different source, change the query or ask for missing details. Report any uncertainty.",
      );
    }
    if (read || retry) this.reads++;
    if (name === "read" || name === "edit" || name === "write") this.fileWork = true;
    if (read) this.seen.set(key, attempts + 1);
    this.pending.set(id, {
      name,
      action,
      key,
      finishing,
      ...(preview ? { preview } : {}),
      ...(path && (name === "write" || name === "edit") ? { changes: path } : {}),
    });
  }
  /** A new observation breaks a streak, including a changed result from the same command.
   * A revision permits a fresh read, but rewriting identical data cannot disguise a loop.
   * Once finishing starts, even a late parallel result cannot reopen general lookups. */
  private observe(action: string, failed: boolean, output: Output) {
    if (this.limited) return;
    if (failed) {
      this.noProgress++;
      return;
    }
    const result = observation(action, output);
    if (this.recent.includes(result)) {
      this.noProgress++;
      this.repeated.add(action);
    } else {
      this.blocks = 0;
      this.noProgress = 0;
      this.repeated.clear();
    }
    this.recent.push(result);
    if (this.recent.length > RECENT_RESULTS) this.recent.shift();
  }
  result(id: string, failed: boolean, output: Output = "") {
    const call = this.pending.get(id);
    if (!call) return;
    this.pending.delete(id);
    this.observe(call.action, failed, output);
    if (failed) {
      const errorText = (
        typeof output === "string" ? output : output.find((c) => c.type === "text")?.text
      )?.slice(0, 2048);
      if (call.preview && errorText && navigationConnectionError(errorText)) {
        const failures = (this.disconnected.get(call.preview)?.failures ?? 0) + 1;
        this.disconnected.set(call.preview, { failures, revision: this.previewRevision });
        if (failures >= 3)
          this.recovery =
            "Stop trying this local preview for this reply. Report that the browser could not connect.";
        else if (failures === 2)
          this.recovery =
            "The preview still did not connect. Wait for startup or fix the server before one final visit. Keep the same URL.";
        else
          this.recovery =
            "Local preview unavailable. Check that the server is running on the requested port and reachable from the browser. Once ready, retry the same URL without changing its query.";
        return;
      }
      this.failed.add(call.key);
      this.recovery =
        errorText && (call.name === "read" || browserRequestTimeout(call.name, errorText))
          ? failureReason(call.name, errorText)
          : "The tool call failed. Respect denials and user restrictions. For a lookup, try a different source or query. Do not repeat the call or claim success.";
    } else {
      if (call.preview) this.disconnected.delete(call.preview);
      if (call.changes || call.name === "bash" || call.name === browserWait) this.previewRevision++;
      if (call.changes) {
        this.revisions.set(call.changes, (this.revisions.get(call.changes) ?? 0) + 1);
        if (call.finishing) {
          this.finalFiles.add(call.changes);
          this.repeated.clear();
        }
      }
      this.recovery = "";
    }
  }
}

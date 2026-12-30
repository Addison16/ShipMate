import {
  type Api,
  contentText,
  getCurrentSystemMessage,
  getCurrentTools,
  type Model,
  normalizeContext,
} from "@earendil-works/pi-ai";
import { MIN_ANSWER_TOKENS } from "@earendil-works/pi-ai/api/simple-options";
import { estimateContextTokens, estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { type ContextWithSystemEvent, convertToLlm } from "@earendil-works/pi-coding-agent";
import {
  appBuildRequest,
  browserNavigate,
  browserRequest,
  browserSnapshot,
  localReplyRoom,
} from "@shipmate/core";

type Messages = ContextWithSystemEvent["messages"];

/** A static list advertises hidden tools like bash and omits direct MCP tools.
 * Use only names from the final request. Never grow the prompt after budgeting. */
export function describeLocalTools(messages: Messages): Messages {
  const names = getCurrentTools(messages).map((t) => t.name);
  const browser = [
    names.includes(browserNavigate) && `Open a URL with ${browserNavigate}.`,
    names.includes(browserSnapshot) && `Read the current page with ${browserSnapshot}.`,
  ]
    .filter(Boolean)
    .join(" ");
  const guide = [
    browser && `Browser available. ${browser}`,
    names.includes("expand_tools") && "Call expand_tools before reporting a missing tool.",
  ]
    .filter(Boolean)
    .join("\n");
  const other = names.filter(
    (name) => ![browserNavigate, browserSnapshot, "expand_tools"].includes(name),
  );
  // A long list used to erase the whole section, including how to find more tools.
  // Keep the short guide even when the other names have to stay in their schemas.
  const compact = names.filter((name) => name === browserNavigate || name === browserSnapshot);
  const summaries = [
    [guide, other.join(", ")].filter(Boolean).join("\n"),
    guide,
    names.join(", "),
    compact.length && `Browser tools — ${compact.join(", ")}`,
  ]
    .filter(Boolean)
    .map((line) => `<tools>\n${line}\n</tools>`);
  return messages.map((m) => {
    if (m.role !== "system" || !m.sections?.tools) return m;
    const budget = estimateTextTokens(m.sections.tools);
    const tools = summaries.find((summary) => estimateTextTokens(summary) <= budget) ?? null;
    return { ...m, sections: { ...m.sections, tools } };
  });
}

/**
 * Pi reserves space before applying the local model's completion limit. With
 * enough tool declarations it can send max_completion_tokens=1 for a greeting.
 * Fit whole schemas into the remaining space, using Pi's own token calculation.
 * This operates on the request copy only, after turn-specific tool visibility.
 */
export function fitLocalTools(messages: Messages, model: Model<Api>): Messages {
  const target = Math.min(MIN_ANSWER_TOKENS, model.maxTokens);
  if (model.contextWindow <= 0 || target <= 1) return messages;
  const system = getCurrentSystemMessage(messages);
  const tools = system?.toolsAdded;
  if (!system || !tools?.length) return messages;
  const available = (candidate: Messages) =>
    localReplyRoom(
      model.contextWindow,
      estimateContextTokens(normalizeContext({ messages: convertToLlm(candidate) })).tokens,
    );
  // A previous usage report may describe a much smaller, different set of
  // tools. Estimate the new set too, including any expand_tools result.
  const rest = messages.filter((m) => m.role !== "system");
  // Date the rebuilt prompt so Pi invalidates the older usage estimate.
  const current = { ...system, timestamp: Date.now() };
  if (available(messages) >= target && available([current, ...rest]) >= target) return messages;
  const withoutTools = [{ ...current, toolsAdded: [] }, ...rest];
  const room = available(withoutTools);
  if (room <= target) return withoutTools;

  const request = rest.findLast((m) => m.role === "user");
  const text = request ? contentText(request.content) : "";
  const words = new Set(text.toLowerCase().match(/[a-z0-9_]+/g) ?? []);
  const building = appBuildRequest(text);
  const browsing = browserRequest.test(text) && !building;
  const priority = (name: string) => {
    if (building && ["write", "publish_app"].includes(name)) return 5;
    if (words.has(name)) return 4;
    if (name === browserNavigate || name === browserSnapshot) return browsing ? 4 : 1;
    if (name === "expand_tools" || name === "ask_person") return 3;
    if (name.split("_").some((w) => w.length > 2 && words.has(w))) return 2;
    if (
      ["search_documents", "read_document", "search_web", "read_web_page", "recall"].includes(name)
    )
      return 1;
    return 0;
  };
  let budget = room - target - 2;
  const keep = new Set<string>();
  for (const t of [...tools].sort((a, b) => priority(b.name) - priority(a.name))) {
    const cost = estimateTextTokens(`${JSON.stringify(t)},`);
    if (cost > budget) continue;
    keep.add(t.name);
    budget -= cost;
  }
  return [{ ...current, toolsAdded: tools.filter((t) => keep.has(t.name)) }, ...rest];
}

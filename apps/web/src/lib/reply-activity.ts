import type { LiveToolDto, OpenRouterReplyDto, ReplyProgressDto } from "@shipmate/core";

export const phaseLabels: Record<ReplyProgressDto["phase"], string> = {
  memory: "Checking memory",
  saving_memory: "Saving the confirmed fix",
  documents: "Searching saved documents",
  waiting: "Waiting for the model",
  thinking: "Thinking",
  preparing_tool: "Preparing a tool call",
  drafting: "Drafting an answer",
  writing: "Writing the reply",
  reviewing: "Reviewing the answer",
  retrying: "Retrying the model request",
  compacting: "Summarizing earlier messages",
};

const tools = new Map([
  ["local_plan", "Planning the steps"],
  ["app_research", "Planning app research"],
  ["app_notes", "Reviewing app references and design"],
  ["app_team", "Coordinating app agents"],
  ["app_base", "Building the first working version"],
  ["app_feature", "Implementing a feature"],
  ["app_check", "Checking the app code"],
  ["app_repair", "Fixing the app code"],
  ["publish_app", "Building and checking the app"],
  ["answer_review", phaseLabels.reviewing],
  ["answer_correction", "Revising the answer"],
  ["recall", phaseLabels.memory],
  ["remember", "Saving to memory"],
  ["forget", "Removing a memory"],
  ["search_documents", phaseLabels.documents],
  ["read_document", "Reading a document"],
  ["search_web", "Searching the web"],
  ["web_search", "Searching the web"],
  ["read_web_page", "Reading a web page"],
  ["web_fetch", "Reading a web page"],
  ["make_picture", "Creating an image"],
  ["helper", "Waiting for a helper"],
  ["bash", "Running a command"],
  ["read", "Reading a file"],
  ["write", "Writing a file"],
  ["edit", "Editing a file"],
]);

/** Keep the exact tool name on the chip and explain the action on the status line. */
export function toolWords(name: string): string {
  const words = name
    .replace(/^mcp__.+?__/, "")
    .replace(/[_-]+/g, " ")
    .trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Working";
}

export function toolActivity(name: string): string {
  const tool = name.replace(/^mcp(?:__shipmate__|_shipmate_)/, "").toLowerCase();
  return tools.get(tool) ?? `Using ${toolWords(name)}`;
}

export function replyActivity(
  chips: LiveToolDto[],
  progress: ReplyProgressDto | undefined,
  text: string,
) {
  const running = chips.filter((t) => t.running);
  const tool = running.at(-1);
  if (tool) {
    if (running.length > 1) return `${toolActivity(tool.name)} + ${running.length - 1} more`;
    if (tool.name === "app_check" && chips.some((c) => c.name === "app_repair"))
      return "Rechecking the app";
    if (tool.name === "answer_review" && chips.some((c) => c.name === "answer_correction"))
      return "Rechecking the revision";
    return toolActivity(tool.name);
  }
  if (progress) return phaseLabels[progress.phase];
  return text ? phaseLabels.writing : phaseLabels.waiting;
}

/** Older and imported chats may have no model metadata. Never use today's settings. */
export function savedRoute(value: unknown): OpenRouterReplyDto | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("requested" in value) ||
    typeof value.requested !== "string" ||
    !value.requested
  )
    return;
  const resolved = "resolved" in value && typeof value.resolved === "string" && value.resolved;
  return resolved && resolved !== value.requested
    ? { requested: value.requested, resolved }
    : { requested: value.requested };
}

export function routeLabel(route: OpenRouterReplyDto, live: boolean): string {
  if (route.resolved) return `${route.resolved} via ${route.requested}`;
  if (route.requested === "openrouter/free" || route.requested === "openrouter/auto")
    return live ? route.requested : `${route.requested} · model not reported`;
  return route.requested;
}

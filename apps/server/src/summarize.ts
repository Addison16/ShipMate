import { browserClick, browserEvaluate, browserNavigate } from "@shipmate/core";

/**
 * A short one-line summary of tool arguments or results for the UI and the audit log. Never
 * throws: it runs inside stream callbacks, where a throw would stop the whole server.
 */
export function summarize(value: unknown): string {
  try {
    return oneLine(describe(value));
  } catch {
    return "";
  }
}

function describe(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "object") return String(value);
  const record = value as Record<string, unknown>;
  // A tool result: { content: [{ type: "text", text }] }.
  if (Array.isArray(record.content)) {
    const block = record.content.find(
      (c): c is { text: unknown } =>
        typeof c === "object" && c !== null && (c as { type?: unknown }).type === "text",
    );
    return typeof block?.text === "string" ? block.text : "";
  }
  // A tool's input may carry the text itself, e.g. Write's { file_path, content }: the other
  // fields say more about the call than the start of the file does.
  const others = Object.keys(record).filter((k) => k !== "content");
  if (typeof record.content === "string" && others.length === 0) return record.content;
  return Object.entries(record)
    .filter(([k]) => k !== "content" || others.length === 0)
    .filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    .map(([k, v]) => `${k}: ${String(v)}`)
    .join(", ");
}

const oneLine = (s: string) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > 140 ? `${flat.slice(0, 139)}…` : flat;
};

/** Match the browser's own connection error, never a code embedded in a URL or page. */
export function navigationConnectionError(text: string) {
  const error = text.replace(
    /^(?:### Error\s+)?(?:Error:\s*)?(?:browserBackend\.callTool:\s*)?(?:page\.goto:\s*)?/,
    "",
  );
  return (
    /^net::ERR_(?:CONNECTION_(?:REFUSED|RESET|CLOSED|TIMED_OUT)|EMPTY_RESPONSE)\b/.test(error) ||
    /^Navigation to "https?:\/\/[^"\n]+" is interrupted by another navigation to "chrome-error:\/\/chromewebdata\/"/.test(
      error,
    )
  );
}

export function browserRequestTimeout(name: string, text: string) {
  return name.startsWith("mcp__browser__") && /MCP request timed out/i.test(text);
}

/**
 * Live summaries can contain private paths, credentials or command output.
 * Use only fixed messages in chat history and the local model's recovery guidance.
 */
export function failureReason(name: string, text: string): string {
  if (name === browserNavigate) {
    if (navigationConnectionError(text))
      return "The browser could not connect. Check that the server is running and reachable on the requested port.";
    if (/^Preview retry blocked/.test(text))
      return "The local preview did not connect. ShipMate stopped repeated visits. Check the server and port.";
    if (/^Preview already opening/.test(text))
      return "The browser was already opening this preview. Wait for that visit to finish.";
    if (/^Navigation blocked/.test(text))
      return "ShipMate blocked a repeated navigation. Review the earlier browser error and any access restrictions.";
  }
  if (/^Repeated (?:file read|call) blocked/i.test(text))
    return "ShipMate blocked a repeated call. Use the previous result or check what changed.";
  if (/^No more tool calls this turn/i.test(text))
    return "The reply reached its tool limit. Continue in a new message.";
  if (/^Only pending edits and verification/.test(text))
    return "The lookup limit was reached. Only pending edits and checks of saved changes remain.";
  if (/is never allowed for this crew member|person declined this action/i.test(text))
    return "This action was not approved. Stop and respect the restriction.";
  if (browserRequestTimeout(name, text))
    return "The browser timed out. An action may have run. Check the current state without replaying it. Split long tests into shorter observations.";
  if (/timed out|timeout exceeded|ETIMEDOUT/i.test(text))
    return "The tool timed out. Check whether the action took effect before trying again.";
  if (name.toLowerCase() === "read") {
    if (/Only files inside |not one of the files you can reach/i.test(text))
      return "This file is outside the crew member’s allowed folders. Stay within the approved workspace.";
    if (/\b(EACCES|EPERM)\b|permission denied|access denied/i.test(text))
      return "Permission denied. The crew member cannot read this file.";
    if (/\bEISDIR\b|is a directory/i.test(text))
      return "The path points to a directory. List its contents and select a file.";
    if (/\bENOTDIR\b/i.test(text))
      return "A folder in the requested path is actually a file. Check the path.";
    if (/\bENOENT\b|no such file|file not found/i.test(text))
      return "File not found. Check the working folder and filename before reading again.";
    if (/beyond end of file|past the end of the file/i.test(text))
      return "The requested line is past the end of the file. Use an earlier line or omit the offset.";
    if (/validation failed|invalid (?:input|arguments)|required property/i.test(text))
      return "The file request was invalid. Supply a path and use line numbers starting at 1.";
    return "The file could not be read. Check the path, access and requested line range.";
  }
  if (name === "read_document" && /no document named|document not found/i.test(text))
    return "Document not found. Check the list of saved documents.";
  if (name === "bash") {
    if (/unmatched quote|unexpected EOF while looking for matching/i.test(text))
      return "Bash found an unmatched quote. Check which steps ran before correcting the command.";
    if (/no rg\b|rg: (command )?not found/i.test(text))
      return "Ripgrep was unavailable in this shell. Use grep or git grep.";
    if (/command not found/i.test(text)) return "The shell could not find the requested command.";
  }
  if (name === browserClick && /missing|current page snapshot/i.test(text))
    return "The browser target was missing. Check a fresh snapshot before clicking.";
  if (name === browserEvaluate && /is not a function/i.test(text))
    return "A page method was unavailable. Check the current state without repeating the action.";
  return "The tool failed. ShipMate does not save raw tool output in chat history.";
}

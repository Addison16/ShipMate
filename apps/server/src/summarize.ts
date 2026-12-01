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

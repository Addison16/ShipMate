import type { LiveToolDto, ServerEvent } from "./api.js";

/** Apply the same already-filtered event to the open chat and the server's reconnect snapshot. */
export function updateLiveTool(
  event: Extract<ServerEvent, { type: "tool" }>,
  previous?: LiveToolDto,
): LiveToolDto {
  const running = event.phase === "start";
  const before = !running && previous?.name === event.toolName ? previous : undefined;
  const summary = event.summary || before?.summary || "";
  const preview = before?.running ? before.summary : before?.preview;
  return {
    id: event.toolCallId,
    name: event.toolName,
    summary,
    ...(preview && preview !== summary ? { preview } : {}),
    running,
    isError: Boolean(event.isError),
  };
}

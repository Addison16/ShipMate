import {
  type Api,
  type AssistantMessage,
  contentText,
  createAssistantMessageEventStream,
  getCurrentSystemPrompt,
  getCurrentTools,
  type ImageContent,
  type Model,
  type SimpleStreamOptions,
  type TextContent,
  type ToolCall,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { clampMaxTokensToContext } from "@earendil-works/pi-ai/api/simple-options";
import { AI, Media, Message, tool } from "@opencode/ai";
import { openaiCompatible } from "@opencode/ai/providers/openai-compatible";

function userPart(part: TextContent | ImageContent) {
  return part.type === "text"
    ? { type: "text" as const, text: part.text }
    : { type: "media" as const, media: Media.base64(part.data, part.mimeType) };
}

/** Project the current transcript into OpenCode, keeping tool call ids paired across turns. */
function toMessages(context: TranscriptContext, vision: boolean) {
  const messages: Message[] = [];
  const pending = new Set<string>();
  const attachments: ImageContent[] = [];
  for (const m of context.messages) {
    switch (m.role) {
      case "user":
        messages.push(
          Message.user(
            typeof m.content === "string"
              ? m.content
              : m.content.filter((part) => vision || part.type === "text").map(userPart),
          ),
        );
        break;
      case "assistant": {
        if (m.stopReason === "error" || m.stopReason === "aborted") break;
        const parts: Extract<Message.AssistantContentInput, { type: "text" | "tool-call" }>[] = [];
        for (const part of m.content) {
          if (part.type === "text") parts.push({ type: "text", text: part.text });
          if (part.type === "toolCall") {
            pending.add(part.id);
            parts.push({
              type: "tool-call",
              id: part.id,
              name: part.name,
              input: part.arguments,
            });
          }
        }
        if (parts.length) messages.push(Message.assistant(parts));
        break;
      }
      case "toolResult": {
        if (!pending.delete(m.toolCallId)) break;
        const images = m.content.filter((p) => p.type === "image");
        messages.push(
          Message.tool({
            id: m.toolCallId,
            name: m.toolName,
            result:
              contentText(m.content) ||
              (images.length ? "[Image returned by tool]" : "[No output]"),
            resultType: "text",
          }),
        );
        // A user message between tool results breaks the batch on strict Chat Completions servers.
        if (vision) attachments.push(...images);
        if (!pending.size && attachments.length) {
          messages.push(Message.user(attachments.map(userPart)));
          attachments.length = 0;
        }
        break;
      }
    }
  }
  return messages;
}

/** Use the registered server and its own credentials for every local request, including
 * tool-free plans and reviews. Translate OpenCode events to Shipmate's saved chat format. */
export function openCodeStream(
  model: Model<Api>,
  context: TranscriptContext,
  options: SimpleStreamOptions = {},
) {
  const stream = createAssistantMessageEventStream();
  const partial: AssistantMessage = {
    role: "assistant",
    provider: model.provider,
    api: model.api,
    model: model.id,
    content: [],
    timestamp: Date.now(),
    stopReason: "pending",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  const ai = AI.make(options.fetch ? { fetch: options.fetch } : {});
  async function run() {
    const provider = openaiCompatible({
      baseURL: model.baseUrl,
      provider: model.provider,
      apiKey: options.apiKey && options.apiKey !== "none" ? options.apiKey : false,
      headers: Object.fromEntries(
        Object.entries(options.headers ?? {}).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      ),
    });
    const local = provider.model(model.id);
    const maxTokens =
      options.maxTokens && options.maxTokens < model.maxTokens
        ? options.maxTokens
        : clampMaxTokensToContext(model, context, model.maxTokens);
    const events = ai.stream(
      {
        model: {
          ...local,
          compatibility: { ...local.compatibility, maxTokensField: "max_tokens" },
        },
        messages: toMessages(context, model.input.includes("image")),
        system: getCurrentSystemPrompt(context.messages),
        tools: getCurrentTools(context.messages).map((t) =>
          tool({
            name: t.name,
            description: t.description,
            input: { ...t.parameters, type: "object" as const },
          }),
        ),
        maxTokens,
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      },
      options.signal ? { signal: options.signal } : {},
    );
    stream.push({ type: "start", partial });
    const indices = new Map<string, number>();
    const incomplete = new Set<string>();
    const completed = new Set<string>();
    for await (const event of events) {
      options.signal?.throwIfAborted();
      const contentIndex =
        "id" in event && event.id ? (indices.get(event.id) ?? partial.content.length) : -1;
      const block = partial.content[contentIndex];
      switch (event.type) {
        case "text-start":
          indices.set(event.id, contentIndex);
          partial.content.push({ type: "text", text: "" });
          stream.push({ type: "text_start", contentIndex, partial });
          break;
        case "text-delta":
          if (block?.type === "text") block.text += event.text;
          stream.push({ type: "text_delta", contentIndex, delta: event.text, partial });
          break;
        case "text-end":
          if (block?.type === "text")
            stream.push({ type: "text_end", contentIndex, content: block.text, partial });
          break;
        case "reasoning-start":
          indices.set(event.id, contentIndex);
          partial.content.push({ type: "thinking", thinking: "" });
          stream.push({ type: "thinking_start", contentIndex, partial });
          break;
        case "reasoning-delta":
          if (block?.type === "thinking") block.thinking += event.text;
          stream.push({ type: "thinking_delta", contentIndex, delta: event.text, partial });
          break;
        case "reasoning-end":
          if (block?.type === "thinking")
            stream.push({ type: "thinking_end", contentIndex, content: block.thinking, partial });
          break;
        case "tool-input-start":
          if (indices.has(event.id))
            throw new Error("Duplicate tool id in the local model response.");
          incomplete.add(event.id);
          indices.set(event.id, contentIndex);
          partial.content.push({ type: "toolCall", id: event.id, name: event.name, arguments: {} });
          stream.push({ type: "toolcall_start", contentIndex, partial });
          break;
        case "tool-input-delta":
          stream.push({ type: "toolcall_delta", contentIndex, delta: event.text, partial });
          break;
        case "tool-input-error":
          throw new Error("The local model returned incomplete tool arguments.");
        case "tool-call": {
          if (completed.has(event.id) || (block && block.type !== "toolCall"))
            throw new Error("Duplicate tool id in the local model response.");
          completed.add(event.id);
          incomplete.delete(event.id);
          const args = event.input;
          if (!args || typeof args !== "object" || Array.isArray(args)) {
            throw new Error("The local model returned invalid tool arguments.");
          }
          const toolCall = {
            type: "toolCall" as const,
            id: event.id,
            name: event.name,
            arguments: args as ToolCall["arguments"],
          };
          partial.content[contentIndex] = toolCall;
          stream.push({ type: "toolcall_end", contentIndex, toolCall, partial });
          break;
        }
        case "finish": {
          if (event.reason === "error" || event.reason === "content-filter") {
            throw new Error(`Local model stopped with ${event.reason}.`);
          }
          if (incomplete.size && event.reason !== "length")
            throw new Error("The local model stopped before finishing the tool call.");
          const usage = event.usage;
          partial.usage.input = usage?.nonCachedInputTokens ?? usage?.inputTokens ?? 0;
          partial.usage.output = usage?.outputTokens ?? 0;
          partial.usage.cacheRead = usage?.cacheReadInputTokens ?? 0;
          partial.usage.cacheWrite = usage?.cacheWriteInputTokens ?? 0;
          partial.usage.totalTokens =
            usage?.totalTokens ??
            partial.usage.input +
              partial.usage.output +
              partial.usage.cacheRead +
              partial.usage.cacheWrite;
          const calls = partial.content.some((p) => p.type === "toolCall");
          partial.stopReason = event.reason === "length" ? "length" : calls ? "toolUse" : "stop";
          stream.push({ type: "done", reason: partial.stopReason, message: partial });
          return;
        }
      }
    }
    throw new Error("Local model stream closed without finishing.");
  }
  void run()
    .catch((cause: unknown) => {
      partial.stopReason = options.signal?.aborted ? "aborted" : "error";
      partial.errorMessage = cause instanceof Error ? cause.message : String(cause);
      stream.push({ type: "error", reason: partial.stopReason, error: partial });
    })
    .finally(() => ai.dispose());
  return stream;
}

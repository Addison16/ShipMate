import {
  type AssistantMessage,
  isContextOverflow,
  isRetryableAssistantError,
} from "@earendil-works/pi-ai";

/**
 * A model call that failed for a reason on the provider's side (an outage, a rate limit, a
 * dropped connection). `message` is short and plain for the chat; `detail` is the provider's
 * own text, shown behind "More details".
 */
export class ModelError extends Error {
  constructor(
    message: string,
    readonly detail: string,
  ) {
    super(message);
    this.name = "ModelError";
  }
}

const SERVICE_NAMES: Record<string, string> = {
  openai: "OpenAI",
  "openai-codex": "ChatGPT",
  anthropic: "Anthropic",
  xai: "xAI",
  google: "Google",
  openrouter: "OpenRouter",
  ollama: "Ollama",
};

/** A person-facing name for a pi provider id, e.g. `openai-codex` → ChatGPT. */
export function serviceName(provider: string | undefined): string {
  return (provider && SERVICE_NAMES[provider]) || "The AI service";
}

/** pi names the API in its errors ("OpenAI API error (520): …"); prefer that when it does. */
function namedIn(raw: string): string | undefined {
  return /^(OpenAI|Anthropic|Mistral|Google|Gemini|xAI|OpenRouter) API error/i.exec(raw)?.[1];
}

const RATE_LIMIT = /\b429\b|rate.?limit|too many requests/i;

/**
 * Turn a temporary provider failure into a short message, keeping the raw text as detail.
 * Uses pi's own test for what is worth retrying, so this matches what was already retried.
 * Anything else (a bad key, a used-up plan, a missing model) comes back unchanged: the raw
 * text says what to fix.
 */
export function friendlyModelError(raw: string, service: string): ModelError | undefined {
  if (!isRetryableAssistantError({ stopReason: "error", errorMessage: raw } as never)) {
    return undefined;
  }
  if (service === serviceName(undefined)) service = namedIn(raw) ?? service;
  const message = RATE_LIMIT.test(raw)
    ? `${service} is busy right now and asked Shipmate to slow down. It tried again a few times. Try again in a minute.`
    : `${service} is having trouble right now, so the reply didn't come through. Shipmate tried again a few times. Try again in a minute.`;
  return new ModelError(message, raw);
}

/** `err` as a ModelError when it is a temporary provider failure; otherwise unchanged. */
export function toModelError(err: unknown, service: string): unknown {
  if (!(err instanceof Error) || err instanceof ModelError) return err;
  const friendly = friendlyModelError(err.message, service);
  return friendly ? Object.assign(friendly, { stack: err.stack }) : err;
}

/**
 * An error whose text is the provider's raw JSON (`400: {"error":{"message":"…"}}`), as the
 * sentence inside it with the raw text as detail. Undefined when there is no JSON to unwrap.
 */
export function unwrapJsonError(raw: string): ModelError | undefined {
  const start = raw.indexOf("{");
  if (start < 0) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(raw.slice(start));
  } catch {
    return undefined;
  }
  const { error, message } = body as { error?: unknown; message?: unknown };
  const inner =
    error && typeof error === "object" ? (error as { message?: unknown }).message : error;
  const text = [inner, message].find((v): v is string => typeof v === "string" && !!v.trim());
  if (!text) return undefined;
  const status = /\b[45]\d\d\b/.exec(raw.slice(0, start))?.[0];
  return new ModelError(`${text.trim()}${status ? ` (error ${status})` : ""}`, raw);
}

/** `32768` → `32K`, `524288` → `512K`. */
function tokenSize(n: number): string {
  return n >= 1024 ? `${Math.round(n / 1024)}K` : String(n);
}

/**
 * The chat no longer fits the model, and pi's own summarising did not make room. A local server
 * either says so (an error) or, more often, is asked for a reply only a token or two long and
 * stops with nothing to show. Both end the turn with a plain next step instead of a blank reply.
 */
export function contextFullError(
  message: AssistantMessage,
  model: { name: string; contextWindow: number } | undefined,
): ModelError | undefined {
  const nothingSaid = !message.content.some(
    (c) => (c.type === "text" && c.text.trim()) || c.type === "toolCall",
  );
  // A blank length stop alone could be a model that spent its whole allowance thinking; a full
  // chat shows as a reply cut to a few tokens, or a prompt that already nearly fills the window.
  const usage = message.usage;
  const prompt = (usage?.input ?? 0) + (usage?.cacheRead ?? 0);
  const output = usage?.output ?? 0;
  const squeezed =
    (output > 0 && output <= 16) ||
    Boolean(model?.contextWindow && prompt >= model.contextWindow * 0.8);
  const full =
    (message.stopReason === "length" && nothingSaid && squeezed) ||
    (message.stopReason === "error" && isContextOverflow(message, model?.contextWindow));
  if (!full) return undefined;
  if (message.errorMessage && /send a smaller max_tokens/i.test(message.errorMessage))
    return new ModelError(
      "The server rejected the reply length. Check the model’s context size or lower Longest reply under Providers.",
      message.errorMessage,
    );
  const size = model?.contextWindow
    ? ` (it holds about ${tokenSize(model.contextWindow)} tokens)`
    : "";
  const name = model?.name ?? "this model";
  return new ModelError(
    `This chat is too long for ${name}${size}. Tap Start fresh to keep going. If the model can hold more, raise its context size on the Providers page.`,
    message.errorMessage ||
      `The model stopped after ${message.usage?.output ?? 0} tokens because the chat filled its context window.`,
  );
}

/**
 * The reply stopped because it reached the longest reply the model is allowed (thinking counts
 * toward it), not because it was done. Returns the note for the chat, or undefined.
 */
export function cutOffNote(
  message: AssistantMessage,
  model: { name: string; provider: string; maxTokens: number } | undefined,
  selfHosted: boolean,
): { content: string; detail: string } | undefined {
  if (message.stopReason !== "length") return undefined;
  const output = message.usage?.output ?? 0;
  const limit = output || model?.maxTokens || 0;
  const name = model?.name ?? "The model";
  const fix = selfHosted
    ? " Clear any Longest reply setting on the Providers page to use the model’s maximum within the available context."
    : " That is the most this model can write at once.";
  return {
    content: "This reply hit its length limit and stopped early.",
    detail: `${name} stopped after ${limit.toLocaleString("en-US")} tokens. Thinking counts toward it.${fix} Tap Continue to pick up where it left off.`,
  };
}

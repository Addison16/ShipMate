import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { SELF_HOSTED_KINDS } from "./kinds.js";
import { openCodeStream } from "./opencode.js";

/** A configured provider with its key already decrypted from the vault. */
export interface ProviderRecord {
  id: string;
  kind: string;
  label: string;
  baseUrl: string | null;
  apiKey: string | null;
  models: string[];
  enabled: boolean;
  /** Context size the owner set for every model on this provider; null means use the server's. */
  contextWindow?: number | null;
  /** Context size per model id as the server reported it. */
  modelContexts?: Record<string, number>;
  /** An optional output limit reported by the server for each model. */
  modelOutputLimits?: Record<string, number>;
  /** Longest reply (tokens) the owner set for every model on this provider; null means no owner limit. */
  maxOutput?: number | null;
  appAgentLimits?: Record<string, number>;
  /** The owner's answer to "can these models see photos"; null means ask the server. */
  vision?: boolean | null;
  /** Per model id, whether the server said it can see images. */
  modelVision?: Record<string, boolean>;
}

/** Whether a self-hosted model gets photos: the owner's setting, else what the server said. */
export function localVision(
  record: Pick<ProviderRecord, "vision" | "modelVision">,
  model: string,
): boolean {
  return record.vision ?? record.modelVision?.[model] ?? false;
}

/**
 * Context size assumed when a self-hosted server does not say. Small on purpose: claiming more
 * than the server holds makes it cut the start of the chat (the instructions) without saying so.
 */
export const DEFAULT_LOCAL_CONTEXT = 32768;

/** The context size OpenCode is told a self-hosted model has: the owner's, the server's, or the default. */
export function localContextWindow(
  record: Pick<ProviderRecord, "contextWindow" | "modelContexts">,
  model: string,
): number {
  return record.contextWindow || record.modelContexts?.[model] || DEFAULT_LOCAL_CONTEXT;
}

/**
 * With no owner override, request all remaining space. The adapter subtracts the
 * prompt, tool schemas and its safety margin on each call. Never send Infinity
 * or a server-specific sentinel through the OpenAI-compatible API.
 */
export function localMaxTokens(
  contextWindow: number,
  owner?: number | null,
  reported?: number,
): number {
  return Math.min(
    contextWindow,
    owner ? Math.max(256, owner) : contextWindow,
    tokens(reported) ?? contextWindow,
  );
}

/** Built-in pi provider ids for the API-key kinds. */
const BUILTIN: Record<string, string> = {
  anthropic: "anthropic",
  openai: "openai",
  xai: "xai",
  google: "google",
  openrouter: "openrouter",
};

/**
 * The pi provider id a record maps to, which is the first half of a `provider/model` ref in
 * crew.yaml. Ollama is `ollama`; an OpenAI-compatible server is named after its label.
 */
export function piProviderId(record: Pick<ProviderRecord, "kind" | "label">): string | undefined {
  if (record.kind in BUILTIN) return BUILTIN[record.kind];
  if (record.kind === "ollama") return "ollama";
  if (record.kind === "openai-compatible") return slugify(record.label) || "local";
  return undefined;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/**
 * Keeps a pi ModelRuntime in step with the providers table: API keys become runtime keys
 * (never written to pi's auth.json), self-hosted servers become registered providers.
 */
export class ProviderBinder {
  #applied = new Map<string, { kind: "key" | "registered" }>();

  constructor(private readonly runtime: ModelRuntime) {}

  async sync(records: ProviderRecord[]): Promise<void> {
    const wanted = new Map<string, ProviderRecord>();
    for (const r of records) {
      const pid = piProviderId(r);
      if (!pid || !r.enabled) continue;
      if (!SELF_HOSTED_KINDS.includes(r.kind) && !r.apiKey) continue;
      wanted.set(pid, r);
    }
    for (const [pid, applied] of this.#applied) {
      if (wanted.has(pid)) continue;
      if (applied.kind === "key") await this.runtime.removeRuntimeApiKey(pid);
      else this.runtime.unregisterProvider(pid);
      this.#applied.delete(pid);
    }
    for (const [pid, r] of wanted) {
      if (SELF_HOSTED_KINDS.includes(r.kind)) {
        if (this.#applied.has(pid)) this.runtime.unregisterProvider(pid);
        this.runtime.registerProvider(pid, {
          name: r.label,
          baseUrl: normalizeBaseUrl(r.baseUrl ?? defaultBaseUrl(r.kind)),
          api: "openai-completions",
          streamSimple: openCodeStream,
          // Ollama ignores the key; a dummy one marks the provider as configured in the registry.
          apiKey: r.apiKey || "none",
          models: r.models.map((id) => {
            const contextWindow = localContextWindow(r, id);
            return {
              id,
              name: id,
              input: localVision(r, id) ? ["text", "image"] : ["text"],
              reasoning: false,
              contextWindow,
              maxTokens: localMaxTokens(contextWindow, r.maxOutput, r.modelOutputLimits?.[id]),
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            };
          }),
        });
        this.#applied.set(pid, { kind: "registered" });
      } else if (r.apiKey) {
        await this.runtime.setRuntimeApiKey(pid, r.apiKey);
        this.#applied.set(pid, { kind: "key" });
      }
    }
  }
}

export function defaultBaseUrl(kind: string): string {
  return kind === "ollama" ? "http://localhost:11434/v1" : "http://localhost:8000/v1";
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Lists the models an OpenAI-compatible server offers (`GET <baseUrl>/models`). */
export async function probeModels(
  baseUrl: string,
  apiKey?: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  return (await probeServer(baseUrl, apiKey, fetchImpl)).models;
}

export interface LocalCapabilities {
  /** Concurrent inference requests, independent of parallel tool calls. */
  slots?: number;
  tools?: boolean;
  thinking?: boolean;
}

/** Only trust explicit flags or a model server's completion capability list.
 * An unknown tool capability preserves the existing OpenAI-compatible behavior. */
export function capabilitiesOf(model: unknown): LocalCapabilities | undefined {
  if (!model || typeof model !== "object") return;
  const m = model as Record<string, unknown>;
  const caps = m.capabilities;
  const flags: LocalCapabilities = {};
  if (Number.isSafeInteger(m.max_concurrent_requests) && Number(m.max_concurrent_requests) > 0)
    flags.slots = Number(m.max_concurrent_requests);
  if (Array.isArray(caps)) {
    if (caps.includes("tools") || caps.includes("completion")) flags.tools = caps.includes("tools");
    if (caps.includes("thinking")) flags.thinking = true;
  }
  if (typeof m.supports_tools === "boolean") flags.tools = m.supports_tools;
  if (typeof m.supports_reasoning === "boolean") flags.thinking = m.supports_reasoning;
  if (Object.keys(flags).length) return flags;
}

export interface ServerProbe {
  capabilities?: Record<string, LocalCapabilities>;
  outputLimits?: Record<string, number>;
  models: string[];
  /** Context size per model id, for the models the server said it for. */
  contexts: Record<string, number>;
  /** Per model id, whether it can see images, for the models the server said it for. */
  vision: Record<string, boolean>;
}

/**
 * Lists a self-hosted server's models and, where it says, how much context each holds. The
 * OpenAI `/models` list has no standard field for it, so this reads the ones servers use:
 * llama.cpp (`meta.n_ctx`), vLLM (`max_model_len`), LM Studio and OpenRouter-style servers
 * (`loaded_context_length`, `context_length`). When the list says nothing it asks llama.cpp's
 * `/props`, LM Studio's `/api/v0/models` and Ollama's `/api/ps`, each optional.
 */
export async function probeServer(
  baseUrl: string,
  apiKey?: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<ServerProbe> {
  const base = normalizeBaseUrl(baseUrl);
  const headers: Record<string, string> = apiKey ? { authorization: `Bearer ${apiKey}` } : {};
  const res = await fetchImpl(`${base}/models`, {
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${baseUrl}/models`);
  const body = (await res.json()) as { data?: unknown[]; models?: unknown[] };
  const contexts: Record<string, number> = {};
  const outputLimits: Record<string, number> = Object.create(null);
  const trained: Record<string, number> = {};
  const vision: Record<string, boolean> = {};
  const ids: string[] = [];
  const explicitTools = new Map<string, boolean>();
  const llama = new Set<string>();
  const capabilities: Record<string, LocalCapabilities> = Object.create(null);
  for (const m of [...(body.data ?? []), ...(body.models ?? [])]) {
    const id = modelId(m);
    if (!id) continue;
    ids.push(id);
    const flags = capabilitiesOf(m);
    const entry = m as Record<string, unknown>;
    if (entry.owned_by === "llamacpp") llama.add(id);
    if (typeof entry.supports_tools === "boolean") explicitTools.set(id, entry.supports_tools);
    if (flags) {
      const prior = capabilities[id];
      // The same server can include both an OpenAI and an Ollama-shaped list.
      // Do not lose an advertised feature to a less specific duplicate.
      capabilities[id] = { ...prior, ...flags, ...(prior?.tools ? { tools: true } : {}) };
    }
    const ctx = contextOf(m);
    if (ctx) contexts[id] = ctx;
    // A generic max_tokens or num_predict may just be a sampling default.
    // Only use explicit output ceilings, including a router's provider-specific limit.
    const top = entry.top_provider as { max_completion_tokens?: unknown } | undefined;
    for (const value of [
      entry.max_output_tokens,
      entry.max_completion_tokens,
      top?.max_completion_tokens,
    ]) {
      const limit = tokens(value);
      if (limit) outputLimits[id] = Math.min(limit, outputLimits[id] ?? limit);
    }
    const train = trainedContextOf(m);
    if (train) trained[id] = train;
    const sees = visionOf(m);
    if (sees !== undefined) vision[id] = sees;
  }
  const models = [...new Set(ids)].sort();
  // llama.cpp can list only "completion" even with a tool-capable template.
  // Share the optional request with context and vision discovery.
  let props: Promise<ServerProperties | undefined> | undefined;
  const properties = () => (props ??= serverProperties(base, headers, fetchImpl));
  const missing = models.filter((id) => !contexts[id]);
  if (missing.length) {
    const extra = await probeExtraContexts(base, headers, fetchImpl, properties());
    for (const id of missing) {
      // The most a model was trained on comes last: llama.cpp often loads it with less.
      const ctx =
        extra.byModel[id] ??
        extra.byModel[id.replace(/:latest$/, "")] ??
        extra.server ??
        trained[id];
      if (ctx) contexts[id] = ctx;
    }
  }
  const unknown = models.filter((id) => vision[id] === undefined);
  if (unknown.length) {
    const extra = await probeExtraVision(
      base,
      headers,
      unknown,
      fetchImpl,
      capabilities,
      properties(),
    );
    for (const id of unknown) {
      const sees = extra.byModel[id] ?? (models.length === 1 ? extra.server : undefined);
      if (sees !== undefined) vision[id] = sees;
    }
  }
  const single = models.length === 1 ? models[0] : undefined;
  if (
    single &&
    !explicitTools.has(single) &&
    (llama.has(single) || props || capabilities[single]?.tools === false)
  ) {
    const template = (await properties())?.chat_template_caps;
    const tools = template?.supports_tools;
    const calls = template?.supports_tool_calls;
    if (typeof tools === "boolean" || typeof calls === "boolean") {
      capabilities[single] = { ...capabilities[single], tools: tools !== false && calls !== false };
    } else if (llama.has(single) && capabilities[single]?.tools === false) {
      // Missing template information is unknown, not an explicit denial.
      delete capabilities[single]?.tools;
      if (!Object.keys(capabilities[single] ?? {}).length) delete capabilities[single];
    }
  }
  // llama.cpp exposes the server's actual inference slots through /props.
  if (single && (llama.has(single) || props)) {
    const slots = (await properties())?.total_slots;
    if (Number.isSafeInteger(slots) && Number(slots) > 0) {
      capabilities[single] = {
        ...capabilities[single],
        slots: Math.min(Number(slots), capabilities[single]?.slots ?? Infinity),
      };
    }
  }
  for (const [id, tools] of explicitTools) capabilities[id] = { ...capabilities[id], tools };
  return {
    models,
    contexts,
    ...(Object.keys(outputLimits).length ? { outputLimits } : {}),
    vision,
    ...(Object.keys(capabilities).length ? { capabilities } : {}),
  };
}

/**
 * Whether a model entry says it can see images: `architecture.input_modalities` (llama.cpp,
 * OpenRouter-style servers), `capabilities` (Ollama, llama.cpp's `multimodal`) or LM Studio's
 * `type: "vlm"`. Undefined when the entry doesn't say.
 */
export function visionOf(m: unknown): boolean | undefined {
  if (!m || typeof m !== "object") return undefined;
  const o = m as Record<string, unknown>;
  const arch = (o.architecture && typeof o.architecture === "object" ? o.architecture : {}) as {
    input_modalities?: unknown;
  };
  if (Array.isArray(arch.input_modalities)) return arch.input_modalities.includes("image");
  if (Array.isArray(o.capabilities)) {
    return o.capabilities.includes("vision") || o.capabilities.includes("multimodal");
  }
  if (typeof o.type === "string" && ["vlm", "llm"].includes(o.type)) return o.type === "vlm";
  return undefined;
}

interface ServerProperties {
  total_slots?: unknown;
  default_generation_settings?: { n_ctx?: unknown };
  modalities?: { vision?: unknown };
  chat_template_caps?: { supports_tools?: unknown; supports_tool_calls?: unknown };
}

async function serverProperties(
  base: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<ServerProperties | undefined> {
  try {
    const res = await fetchImpl(`${base.replace(/\/v1$/, "")}/props`, {
      headers,
      signal: AbortSignal.timeout(5_000),
    });
    return res.ok ? ((await res.json()) as ServerProperties) : undefined;
  } catch {
    return undefined;
  }
}

/** Most models Shipmate asks Ollama about one by one. */
const MAX_SHOW_CALLS = 20;

/**
 * Vision from servers' own endpoints, each optional: LM Studio's `/api/v0/models`, Ollama's
 * `/api/show` per model, and llama.cpp's `/props` (`modalities.vision`, for the one loaded model).
 */
async function probeExtraVision(
  base: string,
  headers: Record<string, string>,
  ids: string[],
  fetchImpl: typeof fetch,
  capabilities: Record<string, LocalCapabilities>,
  properties: Promise<ServerProperties | undefined>,
): Promise<{ byModel: Record<string, boolean>; server?: boolean }> {
  const root = base.replace(/\/v1$/, "");
  const call = async (url: string, body?: unknown): Promise<unknown> => {
    try {
      const res = await fetchImpl(url, {
        ...(body
          ? {
              method: "POST",
              headers: { ...headers, "content-type": "application/json" },
              body: JSON.stringify(body),
            }
          : { headers }),
        signal: AbortSignal.timeout(5_000),
      });
      return res.ok ? await res.json() : undefined;
    } catch {
      return undefined;
    }
  };
  const [props, lmstudio, ...shown] = await Promise.all([
    properties,
    call(`${root}/api/v0/models`),
    ...ids.slice(0, MAX_SHOW_CALLS).map((model) => call(`${root}/api/show`, { model })),
  ]);
  const byModel: Record<string, boolean> = {};
  const list = (lmstudio as { data?: unknown[] } | undefined)?.data;
  for (const m of Array.isArray(list) ? list : []) {
    const id = modelId(m);
    const sees = visionOf(m);
    if (id && sees !== undefined) byModel[id] = sees;
  }
  shown.forEach((info, i) => {
    const id = ids[i];
    const flags = capabilitiesOf(info);
    if (id && flags) capabilities[id] = flags;
    const sees = visionOf(info);
    if (id && sees !== undefined) byModel[id] = sees;
  });
  const modalities = props?.modalities;
  return typeof modalities?.vision === "boolean"
    ? { byModel, server: modalities.vision }
    : { byModel };
}

function modelId(m: unknown): string | undefined {
  if (!m || typeof m !== "object") return undefined;
  const { id, name } = m as { id?: unknown; name?: unknown };
  const value = typeof id === "string" ? id : typeof name === "string" ? name : undefined;
  return value || undefined;
}

/** A positive whole number of tokens, or undefined. */
function tokens(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** The context size a model entry reports; the loaded size wins over the most it could take. */
export function contextOf(m: unknown): number | undefined {
  if (!m || typeof m !== "object") return undefined;
  const o = m as Record<string, unknown>;
  const meta = (o.meta && typeof o.meta === "object" ? o.meta : {}) as Record<string, unknown>;
  return (
    tokens(meta.n_ctx) ??
    tokens(o.loaded_context_length) ??
    tokens(o.max_model_len) ??
    tokens(o.context_length) ??
    tokens(o.context_window) ??
    tokens(o.max_context_length)
  );
}

/** llama.cpp's training window: only a guess at what is loaded, so used after `/props`. */
function trainedContextOf(m: unknown): number | undefined {
  if (!m || typeof m !== "object") return undefined;
  const meta = (m as { meta?: unknown }).meta;
  return meta && typeof meta === "object"
    ? tokens((meta as Record<string, unknown>).n_ctx_train)
    : undefined;
}

/** Context sizes from servers' own endpoints. Every call is optional and quick to give up. */
async function probeExtraContexts(
  base: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  properties: Promise<ServerProperties | undefined>,
): Promise<{ byModel: Record<string, number>; server?: number }> {
  const root = base.replace(/\/v1$/, "");
  const get = async (url: string): Promise<unknown> => {
    try {
      const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(5_000) });
      return res.ok ? await res.json() : undefined;
    } catch {
      return undefined;
    }
  };
  const [props, lmstudio, ollama] = await Promise.all([
    properties,
    get(`${root}/api/v0/models`),
    get(`${root}/api/ps`),
  ]);
  const byModel: Record<string, number> = {};
  for (const list of [
    (lmstudio as { data?: unknown[] } | undefined)?.data,
    (ollama as { models?: unknown[] } | undefined)?.models,
  ]) {
    for (const m of Array.isArray(list) ? list : []) {
      const id = modelId(m);
      const ctx = contextOf(m);
      if (id && ctx) byModel[id] = ctx;
    }
  }
  const settings = props?.default_generation_settings;
  const server = tokens(settings?.n_ctx);
  return server ? { byModel, server } : { byModel };
}

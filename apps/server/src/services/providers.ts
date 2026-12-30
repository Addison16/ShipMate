import type { Api, Model } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelOption, ProviderDto, ProviderKindDto } from "@shipmate/core";
import { type Db, providers, secrets } from "@shipmate/db";
import {
  DEFAULT_LOCAL_CONTEXT,
  defaultBaseUrl,
  type LocalCapabilities,
  localContextWindow,
  localMaxTokens,
  PROVIDER_KINDS,
  ProviderBinder,
  type ProviderRecord,
  piProviderId,
  probeServer,
  providerKind,
  SELF_HOSTED_KINDS,
  type SecretVault,
} from "@shipmate/providers";
import { eq, inArray, sql } from "drizzle-orm";
import { HttpError } from "../auth.js";
import { ChatGptService } from "./chatgpt.js";

type ProviderRow = typeof providers.$inferSelect;

const secretRef = (providerId: string) => `provider:${providerId}`;

/**
 * Provider credentials are instance-wide and set by the owner (Q4). Keys live encrypted in the
 * secrets table and are handed to pi as runtime keys, so they never touch pi's auth.json.
 */
export class ProviderService {
  readonly #binder: ProviderBinder;
  private readonly capabilities = new Map<string, Record<string, LocalCapabilities>>();
  localCapabilities(model: Model<Api>): LocalCapabilities {
    return this.capabilities.get(model.provider)?.[model.id] ?? {};
  }
  #agentLimits = new Map<string, Record<string, number>>();
  appAgentLimit(model: Model<Api>): number {
    const limits = this.#agentLimits.get(model.provider);
    const limit = limits && Object.hasOwn(limits, model.id) ? limits[model.id] : 0;
    return limit && Number.isInteger(limit) && limit > 0 && limit <= 6 ? limit : 0;
  }
  #selfHosted = new Set<string>();
  #configured = new Set<string>();
  /** OpenRouter models the owner picked to show in model pickers; empty shows them all. */
  #openrouterPicks = new Set<string>();

  constructor(
    private readonly db: Db,
    private readonly vault: SecretVault,
    readonly runtime: ModelRuntime,
    /** pi provider ids usable without a row here (tests register a scripted provider). */
    private readonly extraProviders: string[] = [],
  ) {
    this.#binder = new ProviderBinder(runtime);
    this.chatgpt = new ChatGptService(db, vault, runtime);
  }

  /** Sign in with ChatGPT (phase 5): its tokens live in the vault, not in a providers row. */
  readonly chatgpt: ChatGptService;

  kinds(): ProviderKindDto[] {
    return PROVIDER_KINDS.map((k) => ({
      kind: k.kind,
      label: k.label,
      auth: k.auth,
      ...("comingSoon" in k ? { comingSoon: true } : {}),
    }));
  }

  async list(): Promise<ProviderDto[]> {
    const rows = await this.db.select().from(providers).orderBy(providers.createdAt);
    return rows.map((row) => this.#providerDto(row));
  }

  async create(input: {
    kind: string;
    label?: string | undefined;
    baseUrl?: string | undefined;
    apiKey?: string | undefined;
    models?: string[] | undefined;
  }): Promise<ProviderDto> {
    const kind = providerKind(input.kind);
    if (!kind) throw new HttpError(400, `unknown provider kind "${input.kind}"`);
    if ("comingSoon" in kind) throw new HttpError(400, `${kind.label} arrives in a later release`);
    if (kind.kind === "openai-chatgpt")
      throw new HttpError(400, "use Sign in with ChatGPT on the Providers page instead");
    if (kind.kind === "claude-code-cli")
      throw new HttpError(
        400,
        "sign in to Claude Code in the container and pick the backend per crew member",
      );
    if (kind.auth === "api-key" && !input.apiKey)
      throw new HttpError(400, "an API key is required");
    const label = input.label?.trim() || defaultLabel(kind.kind);
    const pid = piProviderId({ kind: kind.kind, label });
    const existing = (await this.db.select().from(providers)).find((p) => piProviderId(p) === pid);
    if (existing) throw new HttpError(409, `a provider named "${pid}" is already configured`);
    const selfHosted = SELF_HOSTED_KINDS.includes(kind.kind);
    const [row] = await this.db
      .insert(providers)
      .values({
        kind: kind.kind,
        label,
        baseUrl: selfHosted ? input.baseUrl?.trim() || defaultBaseUrl(kind.kind) : null,
        models: selfHosted ? cleanModels(input.models) : [],
      })
      .returning();
    if (!row) throw new Error("insert failed");
    if (input.apiKey) await this.#setKey(row.id, input.apiKey);
    await this.sync();
    if (selfHosted) void this.refreshContexts(row.id);
    return this.#dto(row.id);
  }

  async update(
    id: string,
    patch: {
      label?: string | undefined;
      baseUrl?: string | null | undefined;
      apiKey?: string | undefined;
      enabled?: boolean | undefined;
      models?: string[] | undefined;
      contextWindow?: number | null | undefined;
      maxOutput?: number | null | undefined;
      appAgents?: { model: string; limit: number } | undefined;
      vision?: boolean | null | undefined;
    },
  ): Promise<ProviderDto> {
    const row = await this.#row(id);
    const values: Partial<ProviderRow> = {};
    if (patch.label?.trim()) values.label = patch.label.trim();
    if (patch.baseUrl !== undefined && SELF_HOSTED_KINDS.includes(row.kind)) {
      values.baseUrl = patch.baseUrl?.trim() || defaultBaseUrl(row.kind);
      if (values.baseUrl !== row.baseUrl) values.modelOutputLimits = {};
    }
    if (patch.enabled !== undefined) values.enabled = patch.enabled;
    if (patch.models !== undefined) values.models = cleanModels(patch.models);
    if (patch.contextWindow !== undefined && SELF_HOSTED_KINDS.includes(row.kind)) {
      values.contextWindow = patch.contextWindow;
    }
    if (patch.maxOutput !== undefined && SELF_HOSTED_KINDS.includes(row.kind)) {
      values.maxOutput = patch.maxOutput;
    }
    if (patch.vision !== undefined && SELF_HOSTED_KINDS.includes(row.kind)) {
      values.vision = patch.vision;
    }
    const agents = patch.appAgents;
    if (
      agents &&
      (!SELF_HOSTED_KINDS.includes(row.kind) ||
        !(values.models ?? row.models).includes(agents.model))
    ) {
      throw new HttpError(400, "Choose a model on this local server.");
    }
    if (Object.keys(values).length || agents) {
      // Update one key in SQL so simultaneous changes to other models survive.
      await this.db
        .update(providers)
        .set({
          ...values,
          ...(agents
            ? {
                appAgentLimits:
                  agents.limit === 0
                    ? sql`${providers.appAgentLimits} - ${agents.model}::text`
                    : sql`${providers.appAgentLimits} || ${JSON.stringify({ [agents.model]: agents.limit })}::jsonb`,
              }
            : {}),
        })
        .where(eq(providers.id, id));
    }
    if (patch.apiKey !== undefined) {
      if (patch.apiKey === "") await this.#clearKey(id);
      else await this.#setKey(id, patch.apiKey);
    }
    await this.sync();
    if (values.baseUrl !== undefined || values.models !== undefined || patch.apiKey !== undefined) {
      this.capabilities.delete(piProviderId(row) ?? "");
      if (SELF_HOSTED_KINDS.includes(row.kind)) void this.refreshContexts(id);
    }
    return this.#dto(id);
  }

  async remove(id: string): Promise<void> {
    const row = await this.#row(id);
    await this.#clearKey(id);
    this.capabilities.delete(piProviderId(row) ?? "");
    await this.db.delete(providers).where(eq(providers.id, id));
    await this.sync();
  }

  async probe(id: string): Promise<string[]> {
    const row = await this.#row(id);
    if (!SELF_HOSTED_KINDS.includes(row.kind)) {
      throw new HttpError(400, "only self-hosted providers can be probed");
    }
    let found: Awaited<ReturnType<typeof probeServer>>;
    try {
      found = await probeServer(row.baseUrl ?? defaultBaseUrl(row.kind), await this.#key(row));
    } catch (err) {
      throw new HttpError(502, `could not list models: ${(err as Error).message}`);
    }
    await this.db
      .update(providers)
      .set({
        models: found.models,
        modelContexts: found.contexts,
        modelOutputLimits: { ...found.outputLimits },
        modelVision: found.vision,
      })
      .where(eq(providers.id, id));
    await this.sync();
    this.capabilities.set(piProviderId(row) ?? "", found.capabilities ?? {});
    return found.models;
  }

  /**
   * Ask each self-hosted server (or just `id`) how much context its models hold, so pi neither
   * cuts a long chat short nor sends more than the server takes. Runs at boot and after a
   * provider changes; a server that is down keeps the sizes it reported last.
   */
  async refreshContexts(id?: string): Promise<void> {
    await this.#refreshContexts(id).catch(() => {});
  }

  async #refreshContexts(id?: string): Promise<void> {
    const rows = (await this.db.select().from(providers)).filter(
      (r) => SELF_HOSTED_KINDS.includes(r.kind) && r.enabled && (!id || r.id === id),
    );
    let changed = false;
    for (const row of rows) {
      try {
        const {
          contexts,
          vision,
          capabilities,
          outputLimits = {},
          models,
        } = await probeServer(row.baseUrl ?? defaultBaseUrl(row.kind), await this.#key(row));
        this.capabilities.set(piProviderId(row) ?? "", capabilities ?? {});
        const merged = { ...row.modelContexts, ...contexts };
        const sees = { ...row.modelVision, ...vision };
        // Retain the last known limit for offline models. A model that is listed
        // again without a separate output ceiling can use its available context.
        const limits = { ...row.modelOutputLimits, ...outputLimits };
        for (const id of models) {
          if (!Object.hasOwn(outputLimits, id)) delete limits[id];
        }
        if (
          JSON.stringify(merged) === JSON.stringify(row.modelContexts) &&
          JSON.stringify(limits) === JSON.stringify(row.modelOutputLimits) &&
          JSON.stringify(sees) === JSON.stringify(row.modelVision)
        ) {
          continue;
        }
        await this.db
          .update(providers)
          .set({ modelContexts: merged, modelOutputLimits: limits, modelVision: sees })
          .where(eq(providers.id, row.id));
        changed = true;
      } catch {
        // Unreachable right now; the Health page reports that.
      }
    }
    if (changed) await this.sync().catch(() => {});
  }

  /** Every provider with its key decrypted (server-side only: sync and health checks). */
  async records(): Promise<ProviderRecord[]> {
    const rows = await this.db.select().from(providers).orderBy(providers.createdAt);
    const records: ProviderRecord[] = [];
    for (const r of rows) {
      records.push({
        id: r.id,
        kind: r.kind,
        label: r.label,
        baseUrl: r.baseUrl,
        apiKey: await this.#key(r),
        models: r.models,
        enabled: r.enabled,
        contextWindow: r.contextWindow,
        modelContexts: r.modelContexts,
        modelOutputLimits: r.modelOutputLimits,
        maxOutput: r.maxOutput,
        appAgentLimits: r.appAgentLimits,
        vision: r.vision,
        modelVision: r.modelVision,
      });
    }
    return records;
  }

  /** Push the table into pi's ModelRuntime. Called at boot and after every change. */
  async sync(): Promise<void> {
    const records = await this.records();
    await this.#binder.sync(records);
    await this.chatgpt.boot();
    this.#configured = new Set([
      ...this.extraProviders,
      ...records
        .filter((r) => r.enabled && (r.apiKey || SELF_HOSTED_KINDS.includes(r.kind)))
        .map((r) => piProviderId(r))
        .filter((id): id is string => Boolean(id)),
    ]);
    this.#agentLimits.clear();
    for (const r of records) {
      const pid = piProviderId(r);
      if (pid && r.enabled && SELF_HOSTED_KINDS.includes(r.kind) && r.appAgentLimits)
        this.#agentLimits.set(pid, r.appAgentLimits);
    }
    this.#selfHosted = new Set(
      records
        .filter((r) => SELF_HOSTED_KINDS.includes(r.kind))
        .map((r) => piProviderId(r))
        .filter((id): id is string => Boolean(id)),
    );
  }

  /** Whether a pi provider id is one of the owner's own servers (Ollama, OpenAI-compatible). */
  isSelfHosted(provider: string): boolean {
    return this.#selfHosted.has(provider);
  }

  // A missing price or a zero-cost promotion on a paid ID is not a free route.
  // https://openrouter.ai/docs/guides/routing/model-variants/free
  #reviewerKind(m: Model<Api>): ModelOption["reviewerKind"] {
    if (this.isSelfHosted(m.provider)) return "local";
    if (
      m.provider === "openrouter" &&
      (m.id === "openrouter/free" || m.id.endsWith(":free")) &&
      m.cost.input === 0 &&
      m.cost.output === 0
    )
      return "openrouter-free";
    return undefined;
  }

  /** Check on save and again at review time in case the provider or allowed picks changed. */
  async localReviewer(ref: string): Promise<Model<Api> | undefined> {
    return this.offered(await this.available()).find(
      (m) => `${m.provider}/${m.id}` === ref && this.#reviewerKind(m),
    );
  }

  /** The OpenRouter models to offer (OpenRouter page); an empty list offers all of them. */
  setOpenRouterPicks(ids: string[]) {
    this.#openrouterPicks = new Set(ids);
  }

  /**
   * Leaves out OpenRouter models the owner did not pick, so pickers and the Captain's model
   * list are not hundreds long. Crew already on such a model keep running on it.
   */
  offered<T extends { provider: string; id: string }>(models: readonly T[]): T[] {
    if (!this.#openrouterPicks.size) return [...models];
    return models.filter((m) => m.provider !== "openrouter" || this.#openrouterPicks.has(m.id));
  }

  /** Every chat model pi knows, with the ones that have credentials first. */
  async models(): Promise<ModelOption[]> {
    const available = new Set((await this.available()).map((m) => `${m.provider}/${m.id}`));
    const all = this.offered(this.runtime.getModels()).map((m) => {
      const reviewerKind = this.#reviewerKind(m);
      return {
        ref: `${m.provider}/${m.id}`,
        provider: m.provider,
        id: m.id,
        name: m.name,
        available: available.has(`${m.provider}/${m.id}`),
        ...(reviewerKind ? { reviewerKind } : {}),
        images: m.input.includes("image"),
      };
    });
    return all.sort((a, b) => Number(b.available) - Number(a.available));
  }

  /**
   * Models crew can actually use: ones pi has credentials for, from providers configured here.
   * pi would also pick up ambient credentials (env vars, cloud metadata), which an owner did not
   * choose to spend, so those do not count.
   */
  async available(): Promise<Model<Api>[]> {
    return (await this.runtime.getAvailable()).filter(
      (m) => this.#configured.has(m.provider) || this.chatgpt.configures(m.provider),
    );
  }

  async #dto(id: string): Promise<ProviderDto> {
    return this.#providerDto(await this.#row(id));
  }

  #providerDto(row: ProviderRow): ProviderDto {
    const caps = this.capabilities.get(piProviderId(row) ?? "");
    return {
      ...toDto(row),
      appAgentLimits: row.appAgentLimits,
      modelSlots: Object.fromEntries(
        row.models.flatMap((id) => {
          const slots = caps?.[id]?.slots;
          return slots ? [[id, slots]] : [];
        }),
      ),
    };
  }

  async #row(id: string): Promise<ProviderRow> {
    const [row] = await this.db.select().from(providers).where(eq(providers.id, id)).limit(1);
    if (!row) throw new HttpError(404, "provider not found");
    return row;
  }

  async #key(row: ProviderRow): Promise<string | null> {
    if (!row.secretRef) return null;
    const [s] = await this.db.select().from(secrets).where(eq(secrets.ref, row.secretRef)).limit(1);
    return s ? this.vault.decrypt(s.ciphertext) : null;
  }

  async #setKey(id: string, key: string) {
    const ref = secretRef(id);
    const ciphertext = this.vault.encrypt(key.trim());
    await this.db
      .insert(secrets)
      .values({ ref, ciphertext })
      .onConflictDoUpdate({ target: secrets.ref, set: { ciphertext, updatedAt: new Date() } });
    await this.db.update(providers).set({ secretRef: ref }).where(eq(providers.id, id));
  }

  async #clearKey(id: string) {
    await this.db.delete(secrets).where(inArray(secrets.ref, [secretRef(id)]));
    await this.db.update(providers).set({ secretRef: null }).where(eq(providers.id, id));
  }
}

function toDto(r: ProviderRow): ProviderDto {
  return {
    id: r.id,
    kind: r.kind,
    label: r.label,
    baseUrl: r.baseUrl,
    hasSecret: Boolean(r.secretRef),
    enabled: r.enabled,
    models: r.models,
    contextWindow: r.contextWindow,
    modelContexts: r.modelContexts,
    defaultContextWindow: DEFAULT_LOCAL_CONTEXT,
    maxOutput: r.maxOutput,
    modelMaxOutputs: Object.fromEntries(
      r.models.map((m) => [
        m,
        localMaxTokens(localContextWindow(r, m), r.maxOutput, r.modelOutputLimits[m]),
      ]),
    ),
    vision: r.vision,
    modelVision: r.modelVision,
    createdAt: r.createdAt.toISOString(),
  };
}

function defaultLabel(kind: string): string {
  if (kind === "ollama") return "Ollama";
  if (kind === "openai-compatible") return "Local";
  return providerKind(kind)?.label.replace(/ \(.*\)$/, "") ?? kind;
}

function cleanModels(models: string[] | undefined): string[] {
  return [...new Set((models ?? []).map((m) => m.trim()).filter(Boolean))];
}

import type { Api, Model } from "@earendil-works/pi-ai";
import type {
  OpenRouterKeyDto,
  OpenRouterModelDto,
  OpenRouterResponse,
  OpenRouterSpendRow,
} from "@shipmate/core";
import { crewMembers, type Db, secrets, usageEvents, users } from "@shipmate/db";
import type { SecretVault } from "@shipmate/providers";
import { and, desc, eq, gte, like, lt, sql } from "drizzle-orm";
import { HttpError } from "../auth.js";
import type { ProviderService } from "./providers.js";
import type { SettingsService } from "./settings.js";
import { currentMonth, monthRange } from "./usage.js";

/**
 * OpenRouter's official API (https://openrouter.ai/docs/api-reference/overview):
 * - GET /api/v1/key with the normal API key: the key's usage and its own limit
 *   (https://openrouter.ai/docs/api-reference/api-keys/get-current-key)
 * - GET /api/v1/credits with a management key: the account's credits and usage
 *   (https://openrouter.ai/docs/api-reference/get-credits)
 * - GET /api/v1/models: the public model list with prices per token
 *   (https://openrouter.ai/docs/api/api-reference/models/get-models)
 */
export const OPENROUTER_API = "https://openrouter.ai/api/v1";
const PROVIDER = "openrouter";
const SETTINGS_KEY = "openrouter";
const MANAGEMENT_REF = "openrouter:management";
/** OpenRouter's answers are reused this long, so opening the page often costs nothing. */
const KEY_REUSE_MS = 60_000;
const MODELS_REUSE_MS = 3600_000;
const TIMEOUT_MS = 10_000;

interface Saved {
  budgetUsd?: number | null;
  models?: string[];
}

export interface OpenRouterDeps {
  db: Db;
  vault: SecretVault;
  settings: SettingsService;
  providers: Pick<ProviderService, "records" | "runtime" | "setOpenRouterPicks">;
  fetch?: typeof fetch;
  now?: () => Date;
}

const micro = (usd: unknown) =>
  typeof usd === "number" && Number.isFinite(usd) ? Math.round(usd * 1_000_000) : 0;
const microOrNull = (usd: unknown) =>
  typeof usd === "number" && Number.isFinite(usd) ? Math.round(usd * 1_000_000) : null;
/** Price strings are USD per token; shown per million. */
const perMillion = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1_000_000 * 10_000) / 10_000 : null;
};

/**
 * Balance, spend, limits and model choice for OpenRouter in one place. Nothing here sends
 * prompts; it only reads OpenRouter's account endpoints when someone opens the page.
 */
export class OpenRouterService {
  #key: { at: number; forKey: string; dto: OpenRouterKeyDto } | undefined;
  #credits: { at: number; value: NonNullable<OpenRouterResponse["credits"]> } | undefined;
  #models: { at: number; list: OpenRouterModelDto[] } | undefined;

  constructor(private readonly deps: OpenRouterDeps) {}

  #now() {
    return this.deps.now?.() ?? new Date();
  }

  #fetch(path: string, key?: string) {
    const f = this.deps.fetch ?? fetch;
    return f(`${OPENROUTER_API}${path}`, {
      headers: key ? { authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  async #saved(): Promise<Saved> {
    return (await this.deps.settings.getJson<Saved>(SETTINGS_KEY)) ?? {};
  }

  /** Load the picked models into the model pickers (at boot). */
  async boot(): Promise<void> {
    this.deps.providers.setOpenRouterPicks((await this.#saved()).models ?? []);
  }

  async #record() {
    return (await this.deps.providers.records()).find((r) => r.kind === PROVIDER) ?? null;
  }

  async #managementKey(): Promise<string | null> {
    const [row] = await this.deps.db
      .select()
      .from(secrets)
      .where(eq(secrets.ref, MANAGEMENT_REF))
      .limit(1);
    return row ? this.deps.vault.decrypt(row.ciphertext) : null;
  }

  async status(): Promise<OpenRouterResponse> {
    const [record, saved, management, spend] = await Promise.all([
      this.#record(),
      this.#saved(),
      this.#managementKey(),
      this.spend(),
    ]);
    const apiKey = record?.enabled ? record.apiKey : null;
    let key: OpenRouterKeyDto | null = null;
    let keyError: string | null = null;
    if (apiKey) {
      try {
        key = await this.#readKey(apiKey);
      } catch (err) {
        keyError = (err as Error).message;
      }
    }
    let credits: OpenRouterResponse["credits"] = null;
    let creditsError: string | null = null;
    if (management) {
      try {
        credits = await this.#readCredits(management);
      } catch (err) {
        creditsError = (err as Error).message;
      }
    }
    return {
      configured: Boolean(apiKey),
      providerId: record?.id ?? null,
      key,
      keyError,
      credits,
      creditsError,
      hasManagementKey: Boolean(management),
      budgetUsd: saved.budgetUsd ?? null,
      spend,
      picked: saved.models ?? [],
      checkedAt: this.#now().toISOString(),
    };
  }

  async #readKey(apiKey: string): Promise<OpenRouterKeyDto> {
    const now = this.#now().getTime();
    if (this.#key && this.#key.forKey === apiKey && now - this.#key.at < KEY_REUSE_MS) {
      return this.#key.dto;
    }
    const res = await this.#fetch("/key", apiKey).catch(() => {
      throw new Error("OpenRouter couldn't be reached.");
    });
    if (res.status === 401) throw new Error("OpenRouter didn't accept the API key.");
    if (!res.ok) throw new Error(`OpenRouter answered ${res.status}.`);
    const d = ((await res.json()) as { data?: Record<string, unknown> }).data ?? {};
    const dto: OpenRouterKeyDto = {
      label: typeof d.label === "string" ? d.label : "",
      limitMicroUsd: microOrNull(d.limit),
      remainingMicroUsd: microOrNull(d.limit_remaining),
      limitReset: typeof d.limit_reset === "string" ? d.limit_reset : null,
      usedMicroUsd: micro(d.usage),
      usedTodayMicroUsd: micro(d.usage_daily),
      usedWeekMicroUsd: micro(d.usage_weekly),
      usedMonthMicroUsd: micro(d.usage_monthly),
      freeTier: d.is_free_tier === true,
    };
    this.#key = { at: now, forKey: apiKey, dto };
    return dto;
  }

  async #readCredits(management: string): Promise<NonNullable<OpenRouterResponse["credits"]>> {
    const now = this.#now().getTime();
    if (this.#credits && now - this.#credits.at < KEY_REUSE_MS) return this.#credits.value;
    const res = await this.#fetch("/credits", management).catch(() => {
      throw new Error("OpenRouter couldn't be reached.");
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error("OpenRouter didn't accept the management key.");
    }
    if (!res.ok) throw new Error(`OpenRouter answered ${res.status}.`);
    const d = ((await res.json()) as { data?: Record<string, unknown> }).data ?? {};
    const total = micro(d.total_credits);
    const used = micro(d.total_usage);
    const value = { totalMicroUsd: total, usedMicroUsd: used, leftMicroUsd: total - used };
    this.#credits = { at: now, value };
    return value;
  }

  /** This month's OpenRouter use recorded by Shipmate, by model, person and crew member. */
  async spend(): Promise<OpenRouterResponse["spend"]> {
    const month = currentMonth(this.#now());
    const { start, end } = monthRange(month);
    const where = and(
      like(usageEvents.model, `${PROVIDER}/%`),
      gte(usageEvents.createdAt, start),
      lt(usageEvents.createdAt, end),
    );
    const cost = sql<string>`coalesce(sum(${usageEvents.costMicroUsd}), 0)`;
    const calls = sql<string>`count(*)`;
    const tokens = sql<string>`coalesce(sum(${usageEvents.inputTokens} + ${usageEvents.outputTokens} + ${usageEvents.cacheReadTokens} + ${usageEvents.cacheWriteTokens}), 0)`;
    const [byModel, byUser, byCrew] = await Promise.all([
      this.deps.db
        .select({ id: usageEvents.model, cost, calls, tokens })
        .from(usageEvents)
        .where(where)
        .groupBy(usageEvents.model)
        .orderBy(desc(cost)),
      this.deps.db
        .select({ id: usageEvents.userId, name: users.displayName, cost, calls, tokens })
        .from(usageEvents)
        .leftJoin(users, eq(users.id, usageEvents.userId))
        .where(where)
        .groupBy(usageEvents.userId, users.displayName)
        .orderBy(desc(cost)),
      this.deps.db
        .select({ id: crewMembers.slug, name: crewMembers.name, cost, calls, tokens })
        .from(usageEvents)
        .leftJoin(crewMembers, eq(crewMembers.id, usageEvents.crewMemberId))
        .where(where)
        .groupBy(crewMembers.slug, crewMembers.name)
        .orderBy(desc(cost)),
    ]);
    const names = new Map(
      this.deps.providers.runtime
        .getModels()
        .filter((m) => m.provider === PROVIDER)
        .map((m) => [`${PROVIDER}/${m.id}`, m.name]),
    );
    const row = (
      r: { id: string | null; cost: string; calls: string; tokens: string },
      name: string,
    ): OpenRouterSpendRow => ({
      id: r.id,
      name,
      costMicroUsd: Number(r.cost),
      calls: Number(r.calls),
      tokens: Number(r.tokens),
    });
    const modelRows = byModel.map((r) =>
      row(r, names.get(r.id) ?? r.id.slice(PROVIDER.length + 1)),
    );
    return {
      month,
      totalMicroUsd: modelRows.reduce((n, r) => n + r.costMicroUsd, 0),
      byModel: modelRows,
      byUser: byUser.map((r) => row(r, r.name ?? "Removed person or other app")),
      byCrew: byCrew.map((r) => row(r, r.name ?? "Removed agent")),
    };
  }

  /** OpenRouter's model list, cheapest first; pi's catalog when OpenRouter can't be reached. */
  async models(): Promise<{ models: OpenRouterModelDto[]; live: boolean }> {
    const known = new Map(
      this.deps.providers.runtime
        .getModels()
        .filter((m) => m.provider === PROVIDER)
        .map((m) => [m.id, m]),
    );
    const now = this.#now().getTime();
    if (this.#models && now - this.#models.at < MODELS_REUSE_MS) {
      return { models: this.#models.list, live: true };
    }
    try {
      const res = await this.#fetch("/models");
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { data?: unknown[] };
      const list = (body.data ?? [])
        .map((raw) => fromApi(raw, known))
        .filter((m): m is OpenRouterModelDto => m !== null);
      if (!list.length) throw new Error("empty list");
      // Models only pi knows (retired on OpenRouter but still in the catalog) are left out.
      this.#models = { at: now, list: sortModels(list) };
      return { models: this.#models.list, live: true };
    } catch {
      return { models: sortModels([...known.values()].map(fromCatalog)), live: false };
    }
  }

  /** Owner changes: Shipmate's monthly limit, picked models, the management key. */
  async save(patch: {
    budgetUsd?: number | null | undefined;
    models?: string[] | undefined;
    managementKey?: string | undefined;
  }): Promise<OpenRouterResponse> {
    const saved = await this.#saved();
    if (patch.budgetUsd !== undefined) saved.budgetUsd = patch.budgetUsd;
    if (patch.models !== undefined) {
      saved.models = [...new Set(patch.models.map((m) => m.trim()).filter(Boolean))].sort();
      this.deps.providers.setOpenRouterPicks(saved.models);
    }
    await this.deps.settings.setJson(SETTINGS_KEY, saved);
    if (patch.managementKey !== undefined) {
      this.#credits = undefined;
      if (patch.managementKey === "") {
        await this.deps.db.delete(secrets).where(eq(secrets.ref, MANAGEMENT_REF));
      } else {
        const ciphertext = this.deps.vault.encrypt(patch.managementKey.trim());
        await this.deps.db
          .insert(secrets)
          .values({ ref: MANAGEMENT_REF, ciphertext })
          .onConflictDoUpdate({
            target: secrets.ref,
            set: { ciphertext, updatedAt: new Date() },
          });
      }
    }
    return this.status();
  }

  /**
   * Refuse a turn on an OpenRouter model once Shipmate's monthly limit for OpenRouter is used.
   * `ref` is the model the crew member runs on, as `provider/id`.
   */
  async checkBudget(ref: string): Promise<void> {
    if (!ref.startsWith(`${PROVIDER}/`)) return;
    const { budgetUsd } = await this.#saved();
    if (budgetUsd === null || budgetUsd === undefined) return;
    const { totalMicroUsd } = await this.spendTotal();
    if (totalMicroUsd >= budgetUsd * 1_000_000) {
      throw new HttpError(
        402,
        `OpenRouter has reached this month's limit ($${budgetUsd.toFixed(2)}). An owner can raise it on the OpenRouter page.`,
      );
    }
  }

  async spendTotal(): Promise<{ totalMicroUsd: number }> {
    const { start, end } = monthRange(currentMonth(this.#now()));
    const [row] = await this.deps.db
      .select({ cost: sql<string>`coalesce(sum(${usageEvents.costMicroUsd}), 0)` })
      .from(usageEvents)
      .where(
        and(
          like(usageEvents.model, `${PROVIDER}/%`),
          gte(usageEvents.createdAt, start),
          lt(usageEvents.createdAt, end),
        ),
      );
    return { totalMicroUsd: Number(row?.cost ?? 0) };
  }
}

function fromApi(raw: unknown, known: Map<string, Model<Api>>): OpenRouterModelDto | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.id !== "string") return null;
  const pricing = (m.pricing ?? {}) as Record<string, unknown>;
  const arch = (m.architecture ?? {}) as Record<string, unknown>;
  const inputs = Array.isArray(arch.input_modalities) ? arch.input_modalities : [];
  const outputs = Array.isArray(arch.output_modalities) ? arch.output_modalities : ["text"];
  // Only chat models: ones that answer in text.
  if (!outputs.includes("text")) return null;
  const params = Array.isArray(m.supported_parameters) ? m.supported_parameters : [];
  const inPerMillion = perMillion(pricing.prompt);
  const outPerMillion = perMillion(pricing.completion);
  return {
    id: m.id,
    name: typeof m.name === "string" ? m.name : m.id,
    inPerMillion,
    outPerMillion,
    context: typeof m.context_length === "number" ? m.context_length : null,
    images: inputs.includes("image"),
    tools: params.includes("tools"),
    free: inPerMillion === 0 && outPerMillion === 0,
    created: typeof m.created === "number" ? m.created : null,
    usable: known.has(m.id),
  };
}

function fromCatalog(m: Model<Api>): OpenRouterModelDto {
  return {
    id: m.id,
    name: m.name,
    inPerMillion: m.cost.input,
    outPerMillion: m.cost.output,
    context: m.contextWindow || null,
    images: m.input.includes("image"),
    // pi's catalog only lists models it can run with tools.
    tools: true,
    free: !m.cost.input && !m.cost.output,
    created: null,
    usable: true,
  };
}

function sortModels(list: OpenRouterModelDto[]): OpenRouterModelDto[] {
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

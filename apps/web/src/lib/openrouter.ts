import type { OpenRouterModelDto, OpenRouterResponse } from "@shipmate/core";
import { request } from "../api.js";

export const openrouterApi = {
  status: () => request<OpenRouterResponse>("GET", "/api/openrouter"),
  models: () =>
    request<{ models: OpenRouterModelDto[]; live: boolean }>("GET", "/api/openrouter/models"),
  save: (body: { budgetUsd?: number | null; models?: string[]; managementKey?: string }) =>
    request<OpenRouterResponse>("PUT", "/api/openrouter/settings", body),
};

export type ModelSort = "name" | "cheapest" | "newest" | "context";
export interface ModelFilter {
  text: string;
  free: boolean;
  images: boolean;
  tools: boolean;
  picked: boolean;
}

/** "$0.15", "$3", "Free", or "?" per million tokens. */
export function perMillion(n: number | null): string {
  if (n === null) return "?";
  if (n === 0) return "Free";
  return `$${n >= 1 ? Number(n.toFixed(2)) : Number(n.toPrecision(2))}`;
}

/** 128000 → "128K", 1000000 → "1M". */
export function contextLabel(n: number | null): string {
  if (!n) return "";
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1))}M`;
  return `${Math.round(n / 1000)}K`;
}

const price = (m: OpenRouterModelDto) =>
  m.inPerMillion === null || m.outPerMillion === null
    ? Number.POSITIVE_INFINITY
    : m.inPerMillion + m.outPerMillion;

/** The models a search and the filter chips leave, in the chosen order. */
export function filterModels(
  models: OpenRouterModelDto[],
  f: ModelFilter,
  sort: ModelSort,
  picked: ReadonlySet<string>,
): OpenRouterModelDto[] {
  const words = f.text.toLowerCase().split(/\s+/).filter(Boolean);
  const out = models.filter((m) => {
    if (f.free && !m.free) return false;
    if (f.images && !m.images) return false;
    if (f.tools && !m.tools) return false;
    if (f.picked && !picked.has(m.id)) return false;
    const hay = `${m.name} ${m.id}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const by: Record<ModelSort, (a: OpenRouterModelDto, b: OpenRouterModelDto) => number> = {
    name: (a, b) => a.name.localeCompare(b.name),
    cheapest: (a, b) => price(a) - price(b) || a.name.localeCompare(b.name),
    newest: (a, b) => (b.created ?? 0) - (a.created ?? 0) || a.name.localeCompare(b.name),
    context: (a, b) => (b.context ?? 0) - (a.context ?? 0) || a.name.localeCompare(b.name),
  };
  return out.sort(by[sort]);
}

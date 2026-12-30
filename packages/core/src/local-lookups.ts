/** Lookup allowances for a single reply on a self-hosted model. */
export const LOCAL_LOOKUP_MODES = ["standard", "extended", "developer", "unlimited"] as const;
export type LocalLookupMode = (typeof LOCAL_LOOKUP_MODES)[number];
export const DEFAULT_LOCAL_LOOKUP_MODE: LocalLookupMode = "standard";
export const LOCAL_LOOKUP_LIMITS: Record<LocalLookupMode, number | null> = {
  standard: 32,
  extended: 128,
  developer: 512,
  unlimited: null,
};

/** Keep the same headroom for chat templates when selecting tools and sending a request.
 * A fixed 4K reserve would consume the entire window of smaller models. */
export function localReplyRoom(contextWindow: number, promptTokens: number): number {
  const reserve = Math.min(4096, Math.floor(contextWindow / 4));
  return Math.max(1, contextWindow - promptTokens - reserve);
}

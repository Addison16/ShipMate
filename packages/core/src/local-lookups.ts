/** Lookup allowances for a single reply on a self-hosted model. */
export const LOCAL_LOOKUP_MODES = ["standard", "extended", "developer", "unlimited"] as const;
export type LocalLookupMode = (typeof LOCAL_LOOKUP_MODES)[number];
export const DEFAULT_LOCAL_LOOKUP_MODE: LocalLookupMode = "extended";
export const LOCAL_LOOKUP_LIMITS: Record<LocalLookupMode, number | null> = {
  standard: 32,
  extended: 128,
  developer: 512,
  unlimited: null,
};

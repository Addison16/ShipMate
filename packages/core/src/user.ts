import { z } from "zod";

/** Roles are instance-wide. `owner` is created on first boot. */
export const UserRole = z.enum(["owner", "admin", "member"]);
export type UserRole = z.infer<typeof UserRole>;

/** Light, dark, or follow the device's setting. */
export const ThemeMode = z.enum(["auto", "light", "dark"]);
export type ThemeMode = z.infer<typeof ThemeMode>;

/** Accent color presets for the web app. The web app holds their names and swatches. */
export const ColorTheme = z.enum([
  "harbor",
  "open-sea",
  "coral-reef",
  "lighthouse",
  "kelp-forest",
  "admiral",
]);
export type ColorTheme = z.infer<typeof ColorTheme>;

export const MobileShortcut = z.enum([
  "today",
  "bridge",
  "lists",
  "watches",
  "shipyard",
  "crew",
  "servers",
  "menu",
  "search",
  "settings",
  "documents",
  "skills",
  "prompts",
  "providers",
  "health",
  "usage",
  "audit",
  "shared-apps",
  "notifications",
]);
export type MobileShortcut = z.infer<typeof MobileShortcut>;
export const MobileNavigation = z
  .object({
    swipe: z.boolean(),
    inChats: z.boolean(),
    labels: z.boolean(),
    // null follows the default order and the user's current role.
    shortcuts: z
      .array(MobileShortcut)
      .min(1)
      .max(6)
      .refine((ids) => new Set(ids).size === ids.length)
      .nullable(),
  })
  .strict();
export type MobileNavigation = z.infer<typeof MobileNavigation>;

export const ToolCallDisplay = z.enum(["collapsed", "expanded", "hidden"]);
export type ToolCallDisplay = z.infer<typeof ToolCallDisplay>;

/**
 * Per-user web app preferences, stored as JSON on the user row. Unknown or missing values fall
 * back to the defaults, so old rows and removed presets never break sign-in.
 */
export const UserPreferences = z.object({
  mobileNavigation: MobileNavigation.optional().catch(undefined),
  toolCallDisplay: ToolCallDisplay.catch("collapsed"),
  themeMode: ThemeMode.catch("auto"),
  colorTheme: ColorTheme.catch("harbor"),
  /** The app's words when no custom theme is picked: plain AI words, or nautical. */
  style: z.enum(["plain", "nautical"]).catch("plain"),
  /** A custom theme (see theme.ts) painted over the color theme; null for none. */
  customTheme: z.string().uuid().nullable().catch(null),
  /**
   * Apps in chats keep running after their panel closes (the default); false pauses them until
   * they are opened again.
   */
  appsInBackground: z.boolean().catch(true),
  /** On a wide screen, a new app (or a new version) opens beside the chat by itself. */
  appsOpenThemselves: z.boolean().catch(true),
});
export type UserPreferences = z.infer<typeof UserPreferences>;
/** The part of the preferences that decides how the app looks. */
export type AppearancePreferences = Pick<
  UserPreferences,
  "themeMode" | "colorTheme" | "style" | "customTheme"
>;

export function parseUserPreferences(value: unknown): UserPreferences {
  return UserPreferences.parse(value && typeof value === "object" ? value : {});
}

/**
 * The preferences JSON also holds `welcome: "pending"` for someone added after first launch who
 * has not seen the short welcome yet. Missing means done, so people who were aboard before the
 * welcome existed never see it.
 */
export function welcomePending(value: unknown): boolean {
  return (
    !!value && typeof value === "object" && (value as { welcome?: unknown }).welcome === "pending"
  );
}

const text = (max: number) => z.string().max(max).catch("");

/**
 * What the crew should know about one person so nobody repeats themselves to each bot. Stored
 * per user; every field is free text and optional.
 */
export const PersonProfile = z.object({
  diet: text(500).default(""),
  budget: text(500).default(""),
  /** IANA timezone, e.g. America/Chicago. */
  timezone: text(64).default(""),
  /** Work hours, routines, the kids' school and activities. */
  schedule: text(2000).default(""),
  notes: text(2000).default(""),
});
export type PersonProfile = z.infer<typeof PersonProfile>;

/** What this Shipmate is mainly for. It shapes the setup guide and which starter crew it suggests. */
export const SHIPMATE_USES = ["home", "work", "both"] as const;
export const ShipmateUse = z.enum(SHIPMATE_USES);
export type ShipmateUse = z.infer<typeof ShipmateUse>;

/** Facts about the whole household, kept by the owner and admins, read by everyone. */
export const HouseholdFacts = z.object({
  /** What the crew is mainly for; "" when nobody has said. */
  use: z
    .enum(["", ...SHIPMATE_USES])
    .default("")
    .catch(""),
  /** Home town or address used for weather and travel, e.g. "Austin, TX". */
  location: text(200).default(""),
  timezone: text(64).default(""),
  /** Who lives here, kids' ages, pets, shared routines, house rules. */
  notes: text(4000).default(""),
});
export type HouseholdFacts = z.infer<typeof HouseholdFacts>;

export function parsePersonProfile(value: unknown): PersonProfile {
  return PersonProfile.parse(value && typeof value === "object" ? value : {});
}

export function parseHouseholdFacts(value: unknown): HouseholdFacts {
  return HouseholdFacts.parse(value && typeof value === "object" ? value : {});
}

import type { ThemeWordKey, ThemeWordMap, UserDto } from "@shipmate/core";
import type { IconName } from "../components/icons.js";

/** Who can see a destination: everyone, owners and admins, or the owner only. */
export type Access = "all" | "admin" | "owner";

export interface Destination {
  id: string;
  /** Hash path, e.g. "/bridge" or "/settings/appearance". */
  path: string;
  label: string;
  /** One plain line saying what is there; shown under the label and searched. */
  hint: string;
  icon: IconName;
  access: Access;
  /** Extra words people might type for this place (searched, never shown). */
  keywords: string[];
}

export interface SettingsSection extends Destination {
  group: SettingsGroup;
  /** The entry it is listed under; sections sharing one are tabs of each other. */
  under?: SettingsHub;
}

export type SettingsHub = "look" | "chat" | "connections" | "models" | "people" | "care";

/** What the Settings list shows for sections that belong together. */
export const SETTINGS_HUBS: Record<SettingsHub, Pick<Destination, "label" | "hint" | "icon">> = {
  look: { label: "Appearance", hint: "Colors, theme and the phone's bottom bar", icon: "palette" },
  chat: { label: "Chat", hint: "Tool calls, saved prompts and shared apps", icon: "bridge" },
  connections: {
    label: "Connected apps",
    hint: "Discord, Telegram, Slack, shortcuts and imported chats",
    icon: "bridges",
  },
  models: {
    label: "Models and cost",
    hint: "Providers, the default model, spending and limits",
    icon: "providers",
  },
  people: {
    label: "People and sign-in",
    hint: "Invites, roles, caps, single sign-on",
    icon: "users",
  },
  care: {
    label: "Health and logs",
    hint: "Updates, status, history and the server's terminal",
    icon: "health",
  },
};

export type SettingsGroup = "You" | "Crew and tools" | "AI and cost" | "This Shipmate";

/** The everyday places: the whole sidebar besides Settings. */
export const MAIN_NAV: Destination[] = [
  {
    id: "today",
    path: "/today",
    label: "Today",
    hint: "What needs you now",
    icon: "today",
    access: "all",
    keywords: ["approvals", "waiting", "results", "running", "overview", "dashboard", "alerts"],
  },
  {
    id: "bridge",
    path: "/bridge",
    label: "Bridge",
    hint: "Chat with your crew",
    icon: "bridge",
    access: "all",
    keywords: ["chat", "conversation", "message", "talk", "captain", "ask", "home"],
  },
  {
    id: "lists",
    path: "/lists",
    label: "Lists",
    hint: "Groceries, chores, bills",
    icon: "lists",
    access: "all",
    keywords: ["shopping", "todo", "to do", "tasks", "checklist", "grocery"],
  },
  {
    id: "watches",
    path: "/watches",
    label: "Watches",
    hint: "Scheduled jobs, briefings",
    icon: "watches",
    access: "all",
    keywords: ["schedule", "cron", "reminder", "recurring", "morning", "briefing", "timer"],
  },
  {
    id: "shipyard",
    path: "/shipyard",
    label: "Shipyard",
    hint: "GitHub projects",
    icon: "shipyard",
    access: "all",
    keywords: ["github", "code", "repo", "repository", "pull request", "pr", "issues", "work"],
  },
  {
    id: "crew",
    path: "/crew",
    label: "Crew",
    hint: "Your bots",
    icon: "crew",
    access: "all",
    keywords: ["bots", "agents", "members", "starter", "persona", "import", "export"],
  },
  {
    id: "servers",
    path: "/servers",
    label: "Servers",
    hint: "Workloads and alerts",
    icon: "servers",
    access: "owner",
    keywords: [
      "infrastructure",
      "dashboard",
      "server doctor",
      "docker",
      "containers",
      "unraid",
      "proxmox",
      "truenas",
      "monitoring",
      "maintenance",
      "rollback",
      "app planner",
    ],
  },
];

/** Places a custom theme renames, by destination id. */
const THEMED: Partial<Record<string, ThemeWordKey>> = {
  bridge: "bridge",
  watches: "watches",
  shipyard: "shipyard",
  crew: "crew",
};

/** A destination in the words of the person's custom theme; the stock name still finds it. */
export function withWords<T extends Destination>(d: T, words: ThemeWordMap): T {
  const key = THEMED[d.id];
  if (!key || words[key] === d.label) return d;
  return {
    ...d,
    label: words[key],
    hint: d.id === "bridge" ? `Chat with your ${words.crew.toLowerCase()}` : d.hint,
    keywords: [...d.keywords, d.label.toLowerCase()],
  };
}

export const SETTINGS_HOME: Destination = {
  id: "settings",
  path: "/settings",
  label: "Settings",
  hint: "Models, apps, account",
  icon: "settings",
  access: "all",
  keywords: ["preferences", "options", "configure", "admin", "manage"],
};

/**
 * Every settings screen, grouped. Some live at their own older paths (#/providers, #/skills…)
 * so existing links keep working; they still show inside the Settings layout.
 */
export const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    id: "profile",
    path: "/settings/profile",
    group: "You",
    label: "Profile and account",
    hint: "About you, your household, name and password",
    icon: "profile",
    access: "all",
    keywords: [
      "password",
      "email",
      "name",
      "household",
      "timezone",
      "diet",
      "about me",
      "account",
      "home or work",
      "working hours",
    ],
  },
  {
    id: "appearance",
    path: "/settings/appearance",
    group: "You",
    under: "look",
    label: "Appearance",
    hint: "Light or dark mode and color theme",
    icon: "palette",
    access: "all",
    keywords: ["theme", "dark mode", "light mode", "color", "colour", "look"],
  },
  {
    id: "navigation",
    path: "/settings/navigation",
    group: "You",
    under: "look",
    label: "Mobile navigation",
    hint: "Choose bottom bar shortcuts and swipe to open the menu",
    icon: "menu",
    access: "all",
    keywords: ["phone", "tabs", "gestures", "icons", "drawer", "iphone"],
  },
  {
    id: "notifications",
    path: "/settings/notifications",
    group: "You",
    label: "Notifications",
    hint: "Push alerts on this phone or computer",
    icon: "bell",
    access: "all",
    keywords: ["push", "alerts", "devices", "phone"],
  },
  {
    id: "chat",
    path: "/settings/chat",
    group: "You",
    under: "chat",
    label: "Chat and apps",
    hint: "Tool calls, background apps and shared links",
    icon: "bridge",
    access: "all",
    keywords: [
      "tool calls",
      "hide tools",
      "app",
      "game",
      "background",
      "pause",
      "keep running",
      "side panel",
      "share link",
      "shared chat",
    ],
  },
  {
    id: "prompts",
    path: "/prompts",
    group: "You",
    under: "chat",
    label: "Saved prompts",
    hint: "Messages you send often, one tap away",
    icon: "sparkle",
    access: "all",
    keywords: ["prompt", "template", "shortcut", "slash", "snippet", "reuse"],
  },
  {
    id: "shared-apps",
    path: "/shared-apps",
    group: "You",
    under: "chat",
    label: "Shared apps",
    hint: "Apps from your chats with their own link",
    icon: "share",
    access: "all",
    keywords: ["app", "game", "host", "publish", "link", "website", "share", "deploy"],
  },
  {
    id: "skills",
    path: "/skills",
    group: "Crew and tools",
    label: "Skills",
    hint: "Know-how crew members can pick up",
    icon: "skills",
    access: "all",
    keywords: ["instructions", "playbook", "abilities"],
  },
  {
    id: "documents",
    path: "/documents",
    group: "Crew and tools",
    label: "Documents",
    hint: "Manuals and papers your agents can look things up in",
    icon: "document",
    access: "all",
    keywords: ["pdf", "manual", "files", "library", "knowledge", "upload", "papers", "rag"],
  },
  {
    id: "mcp",
    path: "/mcp",
    group: "Crew and tools",
    label: "MCP servers",
    hint: "Extra tools crew members can use",
    icon: "mcp",
    access: "all",
    keywords: ["tools", "integrations", "plugins", "catalog", "connectors"],
  },
  {
    id: "bridges",
    path: "/bridges",
    group: "Crew and tools",
    under: "connections",
    label: "Chat apps",
    hint: "Discord, Telegram and Slack",
    icon: "bridges",
    access: "all",
    keywords: ["discord", "telegram", "slack", "chat bridges", "webhook", "bot token"],
  },
  {
    id: "keys",
    path: "/keys",
    group: "Crew and tools",
    under: "connections",
    label: "Other apps",
    hint: "Keys for Siri Shortcuts, Home Assistant and scripts",
    icon: "key",
    access: "all",
    keywords: ["token", "siri", "shortcut", "home assistant", "script", "curl", "webhook"],
  },
  {
    id: "import",
    path: "/import",
    group: "Crew and tools",
    under: "connections",
    label: "Import chats",
    hint: "Bring your chats over from ChatGPT or Claude",
    icon: "download",
    access: "all",
    keywords: ["chatgpt", "claude", "export", "history", "move", "migrate", "transfer"],
  },
  {
    id: "providers",
    path: "/providers",
    group: "AI and cost",
    under: "models",
    label: "Models and providers",
    hint: "API keys, subscriptions and local models",
    icon: "providers",
    access: "all",
    keywords: [
      "model",
      "api key",
      "openai",
      "anthropic",
      "claude",
      "chatgpt",
      "ollama",
      "local",
      "llm",
      "sign in with chatgpt",
    ],
  },
  {
    id: "models",
    path: "/settings/models",
    group: "AI and cost",
    under: "models",
    label: "Default and local models",
    hint: "The model agents start with, backups and local reasoning",
    icon: "providers",
    access: "all",
    keywords: ["default model", "backup model", "fallback", "reasoning", "reviewer", "instance"],
  },
  {
    id: "openrouter",
    path: "/openrouter",
    group: "AI and cost",
    under: "models",
    label: "OpenRouter",
    hint: "Balance, spending limit and models",
    icon: "cost",
    access: "admin",
    keywords: ["openrouter", "credits", "balance", "budget", "limit", "models", "spend"],
  },
  {
    id: "usage",
    path: "/usage",
    group: "AI and cost",
    under: "models",
    label: "Cost and usage",
    hint: "Spending and tokens by person and bot",
    icon: "cost",
    access: "all",
    keywords: ["cost", "spend", "money", "tokens", "budget", "cap", "limit", "billing"],
  },
  {
    id: "general",
    path: "/settings/general",
    group: "This Shipmate",
    label: "General",
    hint: "Coordinator name, web search and setup guide",
    icon: "general",
    access: "all",
    keywords: [
      "captain",
      "web search",
      "searxng",
      "internet",
      "coordinator",
      "default model",
      "crew default",
      "everyone",
      "setup",
      "onboarding",
      "instance",
    ],
  },
  {
    id: "media",
    path: "/settings/media",
    group: "This Shipmate",
    label: "Photos and voice",
    hint: "Photo uploads, speech-to-text and read-aloud",
    icon: "camera",
    access: "all",
    keywords: [
      "photo",
      "image",
      "voice",
      "speech",
      "microphone",
      "tts",
      "stt",
      "whisper",
      "pet",
      "pets",
      "image generation",
    ],
  },
  {
    id: "sandbox",
    path: "/settings/sandbox",
    group: "This Shipmate",
    label: "Shipyard sandbox",
    hint: "Where crew members' code runs",
    icon: "sandbox",
    access: "owner",
    keywords: [
      "docker",
      "podman",
      "socket",
      "container",
      "tls",
      "vm",
      "kata",
      "isolation",
      "gvisor",
    ],
  },
  {
    id: "users",
    path: "/users",
    group: "This Shipmate",
    under: "people",
    label: "Users",
    hint: "Invite people, roles and spending caps",
    icon: "users",
    access: "admin",
    keywords: ["people", "invite", "family", "members", "role", "admin", "cap"],
  },
  {
    id: "sign-in",
    path: "/settings/sign-in",
    group: "This Shipmate",
    under: "people",
    label: "Single sign-on",
    hint: "Sign in with an OpenID Connect provider",
    icon: "key",
    access: "owner",
    keywords: ["oidc", "sso", "authentik", "authelia", "keycloak", "login"],
  },
  {
    id: "backups",
    path: "/settings/backups",
    group: "This Shipmate",
    label: "Backups",
    hint: "Back up now, download or restore",
    icon: "backup",
    access: "owner",
    keywords: ["backup", "restore", "export", "nightly", "download"],
  },
  {
    id: "health",
    path: "/health",
    group: "This Shipmate",
    under: "care",
    label: "Health and updates",
    hint: "Status checks and one-click updates",
    icon: "health",
    access: "admin",
    keywords: ["status", "update", "upgrade", "version", "diagnostics", "web address"],
  },
  {
    id: "logs",
    path: "/settings/logs",
    group: "This Shipmate",
    under: "care",
    label: "Logs",
    hint: "Restarts, errors and the server log",
    icon: "terminal",
    access: "owner",
    keywords: ["log", "logs", "crash", "restart", "error", "debug", "docker logs", "problem"],
  },
  {
    id: "audit",
    path: "/audit",
    group: "This Shipmate",
    under: "care",
    label: "Audit log",
    hint: "Who did what, and when",
    icon: "audit",
    access: "all",
    keywords: ["history", "activity", "log", "events"],
  },
  {
    id: "terminal",
    path: "/settings/terminal",
    group: "This Shipmate",
    under: "care",
    label: "Terminal",
    hint: "Run commands on the server",
    icon: "terminal",
    access: "owner",
    keywords: ["shell", "console", "command", "docker exec", "bash", "ssh", "login"],
  },
];

export const SETTINGS_GROUPS: SettingsGroup[] = [
  "You",
  "Crew and tools",
  "AI and cost",
  "This Shipmate",
];

export function canSee(user: Pick<UserDto, "role">, access: Access): boolean {
  if (access === "all") return true;
  if (access === "owner") return user.role === "owner";
  return user.role === "owner" || user.role === "admin";
}

export function visibleSections(user: Pick<UserDto, "role">): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((s) => canSee(user, s.access));
}

/** One line of the Settings list: a section, or several behind one entry. */
export interface SettingsEntry extends SettingsSection {
  sections: string[];
}

/** What this person's Settings list shows, with related sections folded into one entry. */
export function settingsEntries(user: Pick<UserDto, "role">): SettingsEntry[] {
  const entries: SettingsEntry[] = [];
  const all = visibleSections(user);
  for (const section of all) {
    const together = section.under ? all.filter((s) => s.under === section.under) : [section];
    if (together[0] !== section) continue;
    // Someone who can open only one of them sees it under its own name.
    const hub = section.under && together.length > 1 ? SETTINGS_HUBS[section.under] : {};
    entries.push({ ...section, ...hub, sections: together.map((s) => s.id) });
  }
  return entries;
}

/** The tabs a settings screen shows: itself and the sections it shares an entry with. */
export function settingsTabs(user: Pick<UserDto, "role">, id: string): SettingsSection[] {
  const all = visibleSections(user);
  const hub = all.find((s) => s.id === id)?.under;
  const tabs = hub ? all.filter((s) => s.under === hub) : [];
  return tabs.length > 1 ? tabs : [];
}

/** Older top-level paths that now live under Settings, and the section each one belongs to. */
const SETTINGS_ROUTES: Record<string, string> = {
  skills: "skills",
  documents: "documents",
  prompts: "prompts",
  "shared-apps": "shared-apps",
  import: "import",
  keys: "keys",
  mcp: "mcp",
  bridges: "bridges",
  discord: "bridges",
  providers: "providers",
  openrouter: "openrouter",
  usage: "usage",
  users: "users",
  audit: "audit",
  health: "health",
};

/**
 * Which settings section a route shows, "" for the Settings overview, or null when the route is
 * not part of Settings at all.
 */
export function settingsSectionFor(route: string[]): string | null {
  const [first, second] = route;
  if (first === "settings") return second ?? "";
  return (first && SETTINGS_ROUTES[first]) ?? null;
}

/** Which main sidebar item to highlight for a route. */
export function activeNavId(route: string[]): string {
  if (settingsSectionFor(route) !== null) return SETTINGS_HOME.id;
  return route[0] || "bridge";
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Rank destinations for the quick-jump box. Every word typed must appear in the label, hint or
 * keywords; label matches rank first, then keyword matches, then hint matches.
 */
export function searchDestinations<T extends Destination>(items: T[], query: string): T[] {
  const words = normalize(query).split(" ").filter(Boolean);
  if (words.length === 0) return items;
  const scored: Array<{ item: T; score: number; index: number }> = [];
  items.forEach((item, index) => {
    const label = normalize(item.label);
    const hint = normalize(item.hint);
    const keywords = item.keywords.map(normalize);
    let score = 0;
    for (const w of words) {
      if (label.startsWith(w) || label.includes(` ${w}`)) score += 6;
      else if (label.includes(w)) score += 4;
      else if (keywords.some((k) => k.startsWith(w) || k.includes(` ${w}`))) score += 3;
      else if (keywords.some((k) => k.includes(w))) score += 2;
      else if (hint.includes(w)) score += 1;
      else return;
    }
    scored.push({ item, score, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((s) => s.item);
}

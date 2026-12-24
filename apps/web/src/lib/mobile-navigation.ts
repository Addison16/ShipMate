import {
  type MobileNavigation,
  MobileShortcut,
  type ThemeWordMap,
  type UserDto,
} from "@shipmate/core";
import {
  canSee,
  type Destination,
  MAIN_NAV,
  SETTINGS_HOME,
  SETTINGS_SECTIONS,
  withWords,
} from "./nav.js";

export const defaultMobileNavigation: MobileNavigation = {
  swipe: true,
  labels: true,
  inChats: false,
  shortcuts: null,
};

export type Shortcut = Pick<Destination, "label" | "icon"> & { id: MobileShortcut; path?: string };
type Viewer = Pick<UserDto, "role">;

export function shortcutOptions(user: Viewer, words?: ThemeWordMap): Shortcut[] {
  const items: Shortcut[] = [];
  for (const d of [...MAIN_NAV, SETTINGS_HOME, ...SETTINGS_SECTIONS]) {
    const id = MobileShortcut.safeParse(d.id);
    if (id.success && canSee(user, d.access))
      items.push({ ...(words ? withWords(d, words) : d), id: id.data });
  }
  return [
    ...items,
    { id: "menu", label: "Menu", icon: "menu" },
    { id: "search", label: "Search", icon: "search" },
  ];
}

/**
 * Filter stored choices again on every render so a role change never leaves a dead tab. The bar
 * holds six, so by default Servers is reached from Today, which shows its alerts, or the menu.
 */
export function visibleShortcuts(
  items: Shortcut[],
  saved: MobileNavigation["shortcuts"],
): Shortcut[] {
  const selected = saved?.flatMap((id) => items.filter((item) => item.id === id));
  return selected?.length
    ? selected
    : items.filter((item) => item.id !== "servers" && MAIN_NAV.some((d) => d.id === item.id));
}

/** Picking an occupied shortcut swaps the two slots. */
export function replaceShortcut(order: MobileShortcut[], slot: number, id: MobileShortcut) {
  const result = [...order];
  const previous = result.indexOf(id);
  const old = order[slot];
  if (previous >= 0 && old) result[previous] = old;
  result[slot] = id;
  return result;
}

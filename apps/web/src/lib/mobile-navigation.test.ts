import { MobileShortcut, parseUserPreferences } from "@shipmate/core";
import { describe, expect, it } from "vitest";
import { replaceShortcut, shortcutOptions, visibleShortcuts } from "./mobile-navigation.js";

describe("mobile shortcuts", () => {
  const owner = shortcutOptions({ role: "owner" });
  const member = shortcutOptions({ role: "member" });
  it("has a destination for every shortcut and fills the six slots by default", () => {
    expect(owner.map((d) => d.id).sort()).toEqual([...MobileShortcut.options].sort());
    expect(visibleShortcuts(owner, null).map((d) => d.id)).toEqual([
      "today",
      "bridge",
      "lists",
      "watches",
      "shipyard",
      "crew",
    ]);
    expect(
      parseUserPreferences({ mobileNavigation: { shortcuts: ["broken"] } }).mobileNavigation,
    ).toBeUndefined();
  });
  it("filters old shortcuts after a role change and falls back if none remain", () => {
    expect(
      visibleShortcuts(member, ["servers", "menu", "health", "search"]).map((d) => d.id),
    ).toEqual(["menu", "search"]);
    expect(visibleShortcuts(member, ["servers"])).toEqual(visibleShortcuts(member, null));
  });
  it("swaps occupied slots and replaces other shortcuts", () => {
    expect(replaceShortcut(["bridge", "menu", "search"], 1, "bridge")).toEqual([
      "menu",
      "bridge",
      "search",
    ]);
    expect(replaceShortcut(["bridge", "menu"], 0, "search")).toEqual(["search", "menu"]);
  });
});

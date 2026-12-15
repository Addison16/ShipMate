import type { MobileNavigation, MobileShortcut } from "@shipmate/core";
import { useState } from "react";
import { api, errorMessage } from "../api.js";
import { useThemeWords } from "../appearance.js";
import { useAuth, useUser } from "../auth.js";
import {
  defaultMobileNavigation,
  replaceShortcut,
  type Shortcut,
  shortcutOptions,
  visibleShortcuts,
} from "../lib/mobile-navigation.js";
import { href } from "../router.js";
import { NavIcon } from "./icons.js";
import { Button, Card, cx, ErrorText, focusRing, Muted } from "./ui.js";

function TabContent({
  item,
  active,
  labels,
}: {
  item: Shortcut;
  active: boolean;
  labels: boolean;
}) {
  return (
    <>
      <span
        className={cx(
          "grid h-7 w-full max-w-12 place-items-center rounded-full",
          active && "bg-accent-100 dark:bg-accent-500/20",
        )}
      >
        <NavIcon name={item.icon} size={labels ? 20 : 22} />
      </span>
      {labels && <span className="max-w-full truncate px-0.5">{item.label}</span>}
    </>
  );
}

const tabClass = (active: boolean) =>
  cx(
    "flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium",
    focusRing,
    active ? "text-accent-700 dark:text-accent-300" : "text-slate-600 dark:text-slate-400",
  );

export function TabBar({
  current,
  section,
  openMenu,
  openSearch,
}: {
  current: string;
  section: string | null;
  openMenu: () => void;
  openSearch: () => void;
}) {
  const user = useUser();
  const prefs = user.preferences.mobileNavigation ?? defaultMobileNavigation;
  const tabs = visibleShortcuts(shortcutOptions(user, useThemeWords()), prefs.shortcuts);
  const selected = tabs.some((item) => item.id === section) ? section : current;
  return (
    <nav
      aria-label="Quick"
      className="flex shrink-0 border-t border-slate-200 bg-white pb-[max(var(--safe-bottom),0.25rem)] md:hidden dark:border-slate-800 dark:bg-slate-900"
    >
      {tabs.map((item) => {
        const active = selected === item.id;
        const content = (
          <TabContent key={item.id} item={item} labels={prefs.labels} active={active} />
        );
        return item.path ? (
          <a
            key={item.id}
            href={href(item.path)}
            aria-label={item.label}
            aria-current={active ? "page" : undefined}
            className={tabClass(active)}
          >
            {content}
          </a>
        ) : (
          <button
            key={item.id}
            type="button"
            aria-label={item.label}
            className={tabClass(false)}
            onClick={item.id === "menu" ? openMenu : openSearch}
          >
            {content}
          </button>
        );
      })}
    </nav>
  );
}

export function MobileNavigationSettings() {
  const user = useUser();
  const { setUser } = useAuth();
  const options = shortcutOptions(user, useThemeWords());
  const original = user.preferences.mobileNavigation ?? defaultMobileNavigation;
  const [pending, setPending] = useState<MobileNavigation | null>(null);
  const draft = pending ?? original;
  const [slot, setSlot] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const tabs = visibleShortcuts(options, draft.shortcuts);
  const order = tabs.map((item) => item.id);
  const index = Math.min(slot, tabs.length - 1);
  const current = tabs[index];
  function edit(changes: Partial<MobileNavigation>) {
    setPending({ ...draft, ...changes });
    setSaved(false);
    setError("");
  }
  function move(to: number) {
    edit({ shortcuts: replaceShortcut(order, index, order[to]) });
    setSlot(to);
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const result = await api.updatePreferences({ mobileNavigation: draft });
      setUser(result.user);
      setPending(null);
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Bottom bar</h2>
          <span className="text-xs text-slate-500">{tabs.length} of 6 shortcuts</span>
        </div>
        <Muted>Tap an icon to change it. Choosing an icon already on the bar swaps the two.</Muted>
        <div className="flex rounded-xl border border-slate-200 bg-slate-50 py-1 dark:border-slate-700 dark:bg-slate-950">
          {tabs.map((item, i) => (
            <button
              key={item.id}
              type="button"
              aria-label={`Edit ${item.label}`}
              aria-pressed={i === index}
              className={tabClass(i === index)}
              onClick={() => setSlot(i)}
            >
              <TabContent item={item} labels={draft.labels} active={i === index} />
            </button>
          ))}
        </div>
        <label className="block text-sm font-medium">
          Shortcut {index + 1}
          <select
            className={cx(
              "mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-base dark:border-slate-600 dark:bg-slate-900",
              focusRing,
            )}
            value={current.id}
            onChange={(ev) =>
              edit({ shortcuts: replaceShortcut(order, index, ev.target.value as MobileShortcut) })
            }
          >
            {options.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11"
            aria-label="Move left"
            disabled={index === 0}
            onClick={() => move(index - 1)}
          >
            <span className="rotate-180">
              <NavIcon name="chevron" />
            </span>
          </Button>
          <Button
            className="min-h-11"
            aria-label="Move right"
            disabled={index === tabs.length - 1}
            onClick={() => move(index + 1)}
          >
            <NavIcon name="chevron" />
          </Button>
          <Button
            className="min-h-11"
            disabled={tabs.length === 1}
            onClick={() => {
              edit({ shortcuts: order.filter((id) => id !== current.id) });
              setSlot(Math.max(0, index - 1));
            }}
          >
            Remove
          </Button>
          {tabs.length < 6 && (
            <Button
              className="min-h-11"
              onClick={() => {
                const next = options.find((item) => !order.includes(item.id));
                if (next) {
                  edit({ shortcuts: [...order, next.id] });
                  setSlot(order.length);
                }
              }}
            >
              + Add
            </Button>
          )}
        </div>
      </Card>
      <Card className="divide-y divide-slate-200 py-0 dark:divide-slate-700">
        {(
          [
            [
              "swipe",
              "Swipe to open the menu",
              "Swipe right from near the left edge. Swipe left to close. If your browser goes back, start a little farther in.",
            ],
            ["labels", "Show icon labels", "Keep the names under the shortcuts."],
            ["inChats", "Keep the bar in chats", "Turn this off for more space to read and type."],
          ] as const
        ).map(([key, title, hint]) => (
          <label
            key={key}
            className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-3"
          >
            <span>
              <span className="block text-sm font-medium">{title}</span>
              <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>
            </span>
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-accent-600"
              checked={draft[key]}
              onChange={(ev) => edit({ [key]: ev.target.checked })}
            />
          </label>
        ))}
      </Card>
      <div className="sticky bottom-0 flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <Button className="min-h-11" variant="primary" disabled={!pending} onClick={save}>
          {busy ? "Saving…" : "Save changes"}
        </Button>
        <Button
          className="min-h-11"
          variant="ghost"
          onClick={() => {
            edit(defaultMobileNavigation);
            setSlot(0);
          }}
        >
          Reset
        </Button>
        <span role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
          {saved ? "Saved" : ""}
        </span>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      <Muted>Saved to your account for phones and narrow windows.</Muted>
    </fieldset>
  );
}

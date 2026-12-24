import { type ReactNode, useEffect, useRef } from "react";
import { useThemeText } from "../appearance.js";
import { useUser } from "../auth.js";
import {
  SETTINGS_GROUPS,
  type SettingsSection,
  settingsEntries,
  settingsTabs,
} from "../lib/nav.js";
import { href } from "../router.js";
import { NavIcon } from "./icons.js";
import { cx, focusRing } from "./ui.js";

/**
 * A settings screen with its neighbours one click away: a grouped list on wide screens, a
 * "Settings" back link on phones. The overview itself (#/settings) renders without it.
 */
export function SettingsLayout({
  current,
  updateAvailable,
  children,
}: {
  current: string;
  updateAvailable: boolean;
  children: ReactNode;
}) {
  const user = useUser();
  const t = useThemeText();
  const entries = settingsEntries(user);
  const tabs = settingsTabs(user, current);
  return (
    <div className="flex min-h-full">
      <nav
        aria-label="Settings"
        className="sticky top-0 hidden max-h-dvh w-60 shrink-0 overflow-y-auto border-r border-slate-200 px-2 py-4 lg:block dark:border-slate-800"
      >
        <a
          href={href("/settings")}
          className={cx(
            "mb-3 flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold text-slate-900 hover:text-accent-700 dark:text-white dark:hover:text-accent-300",
            focusRing,
          )}
        >
          Settings
        </a>
        <div className="space-y-4">
          {SETTINGS_GROUPS.map((group) => {
            const items = entries.filter((s) => s.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group}>
                <p className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                  {t(group)}
                </p>
                <ul className="space-y-0.5">
                  {items.map((s) => {
                    const active = s.sections.includes(current);
                    return (
                      <li key={s.id}>
                        <a
                          href={href(s.path)}
                          aria-current={active ? "page" : undefined}
                          className={cx(
                            "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors",
                            focusRing,
                            active
                              ? "bg-accent-50 font-medium text-accent-800 dark:bg-accent-500/15 dark:text-accent-100"
                              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100",
                          )}
                        >
                          <span
                            className={cx(
                              active
                                ? "text-accent-600 dark:text-accent-300"
                                : "text-slate-500 dark:text-slate-400",
                            )}
                          >
                            <NavIcon name={s.icon} size={16} />
                          </span>
                          {t(s.label)}
                          {s.sections.includes("health") && updateAvailable && (
                            <span className="ml-auto rounded-full bg-accent-100 px-2 py-0.5 text-xs font-medium text-accent-800 dark:bg-accent-500/20 dark:text-accent-200">
                              New
                            </span>
                          )}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </nav>
      <div className="min-w-0 flex-1">
        <div className="-mb-3 px-4 pt-1.5 sm:mb-0 sm:px-6 sm:pt-3 lg:hidden">
          <a
            href={href("/settings")}
            className={cx(
              "inline-flex items-center gap-1 rounded-md py-2 pr-3 text-sm font-medium text-accent-700 dark:text-accent-300",
              focusRing,
            )}
          >
            <NavIcon name="back" size={16} />
            Settings
          </a>
        </div>
        {tabs.length > 0 && <SettingsTabs tabs={tabs} current={current} />}
        <div key={current} className="animate-page-in">
          {children}
        </div>
      </div>
    </div>
  );
}

/** The neighbours under the same Settings entry; the row scrolls sideways on a phone. */
function SettingsTabs({ tabs, current }: { tabs: SettingsSection[]; current: string }) {
  const t = useThemeText();
  const active = useRef<HTMLAnchorElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: bring the tab in view when it changes
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [current]);
  return (
    <nav
      aria-label="Related settings"
      className="mt-3 -mb-1 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] sm:mb-0 sm:px-6"
    >
      {tabs.map((s) => (
        <a
          key={s.id}
          ref={s.id === current ? active : undefined}
          href={href(s.path)}
          aria-current={s.id === current ? "page" : undefined}
          className={cx(
            "inline-flex min-h-9 shrink-0 items-center rounded-full border px-3.5 text-sm font-medium",
            focusRing,
            s.id === current
              ? "border-accent-600 bg-accent-50 text-accent-800 dark:border-accent-500 dark:bg-accent-500/15 dark:text-accent-100"
              : "border-slate-200 bg-white text-slate-700 hover:border-accent-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300",
          )}
        >
          {t(s.label)}
        </a>
      ))}
    </nav>
  );
}

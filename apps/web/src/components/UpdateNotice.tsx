import { useState } from "react";
import { api } from "../api.js";
import { isAdmin, useUser } from "../auth.js";
import { availableUpdate } from "../lib/health.js";
import { useResource } from "../lib/useResource.js";
import { href } from "../router.js";
import { NavIcon } from "./icons.js";
import { cx, focusRing } from "./ui.js";

/** One subscription for the sidebar and drawer. Health runs its own check, including manual refreshes. */
export function useUpdateNotice(onHealth: boolean) {
  const user = useUser();
  const enabled = isAdmin(user) && !onHealth;
  const status = useResource(
    () => (enabled ? api.releaseStatus() : Promise.resolve(null)),
    [user.id, enabled],
    enabled ? 15 * 60_000 : 0,
  );
  const key = `shipmate.dismissedUpdate.${user.id}`;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  });

  if (!enabled || status.error) return null;
  const update = availableUpdate(status.data, dismissed);
  if (!update) return null;
  return {
    ...update,
    dismiss() {
      setDismissed(update.latest);
      try {
        localStorage.setItem(key, update.latest);
      } catch {
        // Dismissal still works for this session when browser storage is blocked.
      }
    },
  };
}

export function UpdateNotice({
  current,
  latest,
  dismiss,
  onNavigate,
}: {
  current: string;
  latest: string;
  dismiss: () => void;
  onNavigate: () => void;
}) {
  return (
    <div className="mx-2 mb-2 flex animate-page-in items-start rounded-xl border border-accent-200 bg-accent-50 text-accent-900 dark:border-accent-500/30 dark:bg-accent-500/10 dark:text-accent-100">
      <a
        href={href("/health")}
        onClick={onNavigate}
        className={cx("group min-w-0 flex-1 rounded-lg py-2.5 pl-3", focusRing)}
      >
        <span role="status" className="block">
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            <NavIcon name="download" size={16} />
            Update available
          </span>
          <span className="mt-1 block break-all text-xs tabular-nums">
            v{current} → v{latest}
          </span>
        </span>
        <span className="mt-1.5 flex items-center gap-1 text-xs font-semibold text-accent-700 group-hover:underline dark:text-accent-300">
          Review update <NavIcon name="chevron" size={14} />
        </span>
      </a>
      <button
        type="button"
        aria-label={`Dismiss update for v${latest}`}
        title={`Dismiss update for v${latest}`}
        onClick={dismiss}
        className={cx(
          "m-0.5 grid size-9 shrink-0 place-items-center rounded-lg hover:bg-accent-100 dark:hover:bg-accent-500/20",
          focusRing,
        )}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="m4 4 8 8m0-8-8 8"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}

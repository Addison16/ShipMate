import type { HostDto, MaintenancePolicy } from "@shipmate/core";
import { useState } from "react";
import { Badge, Button, cx, Muted } from "./ui.js";

export function MaintenanceEditor({
  host,
  busy,
  save,
}: {
  host: HostDto;
  busy: boolean;
  save: (next: MaintenancePolicy) => void;
}) {
  const { maintenance: original } = host;
  const [draft, setDraft] = useState<MaintenancePolicy | null>(null);
  const value = draft ?? original;
  const choices = [...new Set([...host.autoRestart, ...original.restartTargets])];
  const canStart =
    host.access === "manage" && host.changes && host.backups && host.online && !host.native;
  function toggle(name: string, on: boolean) {
    setDraft({
      ...value,
      restartTargets: on
        ? [...value.restartTargets, name]
        : value.restartTargets.filter((n) => n !== name),
    });
  }
  const pill = original.restartTargets.length
    ? `${original.restartTargets.length} auto`
    : original.monitor
      ? "Alerts on"
      : "Off";
  const changed = JSON.stringify(value) !== JSON.stringify(original);
  return (
    <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50/80 text-sm dark:border-slate-700 dark:bg-slate-950/30">
      <summary className="cursor-pointer px-3 py-2.5 font-medium">
        Maintenance policy{" "}
        <span className="ml-1">
          <Badge tone={original.monitor ? "ok" : "neutral"}>{pill}</Badge>
        </span>
      </summary>
      <fieldset disabled={busy} className="min-w-0 space-y-3 px-3 pb-3">
        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            className="mt-1 size-4 shrink-0 accent-teal-600"
            checked={value.monitor}
            onChange={(e) =>
              setDraft(
                e.target.checked
                  ? { ...value, monitor: true }
                  : { monitor: false, investigate: false, restartTargets: [] },
              )
            }
          />
          <span>
            <strong className="font-medium">Monitor health and send alerts</strong>
            <span className="block text-xs leading-5 text-slate-500 dark:text-slate-400">
              Track incidents and recoveries in Servers. Phone alerts use your routine notification
              settings.
            </span>
          </span>
        </label>
        <label className={cx("flex items-start gap-2.5", !value.monitor && "opacity-60")}>
          <input
            type="checkbox"
            disabled={!value.monitor}
            className="mt-1 size-4 shrink-0 accent-teal-600"
            checked={value.investigate}
            onChange={(e) => setDraft({ ...value, investigate: e.target.checked })}
          />
          <span>
            <strong className="font-medium">Investigate automatically</strong>
            <span className="block text-xs leading-5 text-slate-500 dark:text-slate-400">
              Save Server Doctor evidence and next steps when an alert opens. Uses local rules
              without calling a model.
            </span>
          </span>
        </label>
        {(host.platform === "docker" || host.platform === "unraid") && !host.native && (
          <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
            <p className="font-medium">Restart failed containers</p>
            <Muted>
              Only after a running container stays down for three checks over at least 20 seconds.
              One automatic attempt per container every six hours.
            </Muted>
            {(!canStart || !choices.length) && (
              <p className="rounded-lg bg-white p-2.5 text-xs leading-5 dark:bg-slate-900">
                Needs a live connector, management access, changes enabled, a private{" "}
                <code>backupDir</code> and workload names in <code>autoRestart</code> on the host.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {choices.map((name) => {
                const checked = value.restartTargets.includes(name);
                const blocked = host.protectedTargets.includes(name);
                const disabled =
                  !value.monitor ||
                  (!checked &&
                    (blocked ||
                      !canStart ||
                      !host.autoRestart.includes(name) ||
                      !host.targets.includes(name)));
                return (
                  <label
                    key={name}
                    className={cx(
                      "flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2 text-xs",
                      checked
                        ? "border-amber-400 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
                        : "border-control",
                      disabled && "opacity-60",
                    )}
                  >
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={checked}
                      onChange={(e) => toggle(name, e.target.checked)}
                    />
                    <span className="break-all">
                      {name}
                      {blocked ? " · Protected" : ""}
                    </span>
                  </label>
                );
              })}
            </div>
            {value.restartTargets.length > 0 && (
              <p className="text-xs font-medium text-amber-800 dark:text-amber-200">
                These automatic starts can run without a new approval. Updates, launches and
                rollbacks always ask.
              </p>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={!changed || busy}
            onClick={() => save(value)}
          >
            Save policy
          </Button>
          {changed && (
            <Button size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          )}
        </div>
      </fieldset>
    </details>
  );
}

import type { HostPlatform } from "@shipmate/core";
import { useState } from "react";
import { type IconName, NavIcon } from "./icons.js";
import { Button, cx, Muted, TextField } from "./ui.js";

export type Scope = "host" | "discover" | "manual";

export function workloadNoun(platform: HostPlatform) {
  return platform === "proxmox" ? "guests" : platform === "truenas" ? "apps" : "containers";
}

export function ServerScope({
  platform,
  scope,
  select,
}: {
  platform: HostPlatform;
  scope: Scope;
  select: (scope: Scope) => void;
}) {
  const options: [Scope, IconName, string, string][] = [
    ["host", "health", "Host status only", "Check server health. No names needed."],
  ];
  options.push([
    "discover",
    "search",
    `Find ${workloadNoun(platform)} automatically`,
    platform === "proxmox"
      ? "List VM and LXC names and IDs from this node once. Pick which to monitor."
      : platform === "truenas"
        ? "List installed TrueNAS app IDs once. Pick which to monitor."
        : "Run the command, then pick from running and stopped containers.",
  ]);
  options.push([
    "manual",
    "pencil",
    platform === "proxmox"
      ? "Enter guest IDs"
      : platform === "truenas"
        ? "Enter app IDs"
        : "Enter container names",
    "Share only the names or IDs you type.",
  ]);
  return (
    <fieldset className="space-y-2">
      <legend className="font-semibold">What should Shipmate monitor?</legend>
      {options.map(([value, icon, label, hint]) => (
        <label
          key={value}
          className={cx(
            "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors focus-within:ring-2 focus-within:ring-accent-500",
            scope === value
              ? "border-accent-600 bg-accent-50 dark:border-accent-400 dark:bg-accent-950/50"
              : "border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800",
          )}
        >
          <span className="mt-0.5 text-accent-700 dark:text-accent-300">
            <NavIcon name={icon} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{label}</span>
            <span className="mt-0.5 block text-xs leading-5 text-slate-600 dark:text-slate-300">
              {hint}
            </span>
          </span>
          <input
            type="radio"
            name="server-scope"
            className="mt-1 size-4 accent-accent-700"
            aria-label={label}
            checked={scope === value}
            onChange={() => select(value)}
          />
        </label>
      ))}
    </fieldset>
  );
}

export function WorkloadSelection({
  platform,
  labels,
  containers,
  changes,
  busy,
  confirm,
}: {
  platform: HostPlatform;
  labels?: Record<string, string> | undefined;
  containers: string[];
  changes: boolean;
  busy: boolean;
  confirm: (targets: string[]) => void;
}) {
  const [selection, setSelection] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const noun = workloadNoun(platform);
  const query = filter.trim().toLowerCase();
  const shown = containers.filter(
    (name) => name.toLowerCase().includes(query) || labels?.[name]?.toLowerCase().includes(query),
  );
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-lg font-semibold">Choose {noun}</h3>
        <Muted>
          <strong>Keep the terminal open.</strong> Select what to monitor. New {noun} stay
          unselected.
        </Muted>
      </div>
      {containers.length > 0 ? (
        <>
          {(containers.length > 6 || (platform === "proxmox" && containers.length > 1)) && (
            <TextField
              label={`Filter ${noun}`}
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <strong className="mr-auto" role="status">
              {selection.length} of {containers.length} selected
            </strong>
            {containers.length <= 80 && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setFilter("");
                  setSelection([...new Set([...selection, ...shown])]);
                }}
              >
                {filter.trim() ? "Select shown" : "Select all"}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || !selection.length}
              onClick={() => setSelection([])}
            >
              Clear
            </Button>
          </div>
          <div className="max-h-[33dvh] divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
            {shown.map((name) => {
              const checked = selection.includes(name);
              return (
                <label
                  key={name}
                  className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-accent-700"
                    disabled={busy || (!checked && selection.length >= 80)}
                    checked={checked}
                    onChange={() =>
                      setSelection(
                        checked ? selection.filter((n) => n !== name) : [...selection, name],
                      )
                    }
                  />
                  <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                    {labels?.[name] && (
                      <span className="break-all text-sm font-medium">{labels[name]}</span>
                    )}
                    <span
                      className={cx(
                        "break-all font-mono text-sm",
                        platform === "proxmox" &&
                          "rounded-md bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800",
                      )}
                    >
                      {name}
                    </span>
                  </span>
                </label>
              );
            })}
            {!shown.length && <p className="p-3">No matching names.</p>}
          </div>
          {containers.length > 80 && <Muted>Choose up to 80 {noun}.</Muted>}
        </>
      ) : (
        <p>No supported {noun} found. Check access in the host terminal or use host status only.</p>
      )}
      {changes && (
        <p className="text-amber-800 dark:text-amber-300">
          Choose at least one test workload. Leave out Shipmate, its database, your proxy and other
          critical services. Confirm the list in the terminal to allow approved actions.
        </p>
      )}
      <Button
        className="w-full"
        variant="primary"
        disabled={busy || (changes && !selection.length)}
        onClick={() => confirm(selection)}
      >
        {selection.length || changes ? "Confirm selection" : "Continue with host status only"}
      </Button>
    </div>
  );
}

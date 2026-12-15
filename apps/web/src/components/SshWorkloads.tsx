import type { ServerDetail, SshDiscovery, SshWorkloadSelection } from "@shipmate/core";
import { useId, useState } from "react";
import { errorMessage, request } from "../api.js";
import { Button, ErrorText } from "./ui.js";

type Mode = SshWorkloadSelection["mode"];

export function SshWorkloads({
  host,
  saved,
  manual,
}: {
  host: ServerDetail;
  saved: (data: { hosts: ServerDetail[] }) => void;
  manual: (names: string[]) => void;
}) {
  const [view, setView] = useState<SshDiscovery | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>("monitor");
  const [busy, setBusy] = useState<"finding" | "saving" | null>(null);
  const [failure, setFailure] = useState("");
  const [result, setResult] = useState<SshWorkloadSelection | null>(null);
  const group = useId();
  const url = `/api/servers/${encodeURIComponent(host.id)}/ssh`;
  const connected = new Set(host.targets.filter((t) => !t.sshOnly).map((t) => t.name));
  const available = (view?.containers ?? []).filter((n) => !connected.has(n));
  const monitor = mode === "monitor";
  const watched = view?.watched ?? [];
  const choices = [...new Set(monitor ? [...available, ...watched] : available)];
  const total = (view?.configured ?? 0) + new Set(monitor ? picked : [...watched, ...picked]).size;
  const all = choices.every((n) => picked.includes(n));
  const removed = monitor ? watched.filter((n) => !picked.includes(n)).length : 0;
  const unchanged = monitor ? !removed && picked.length === watched.length : !picked.length;
  const verified = result?.names.every((n) => connected.has(n));
  const pending = result?.mode === "manage" && !verified;

  async function discover() {
    setBusy("finding");
    setFailure("");
    try {
      const next = await request<SshDiscovery>("POST", `${url}/discover`, {});
      setView(next);
      setMode("monitor");
      setPicked(next.watched);
      setResult(null);
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!view || busy || unchanged || total > 80) return;
    setFailure("");
    setBusy("saving");
    const selection = { mode, names: picked, binding: view.binding };
    try {
      const data = await request<{ hosts: ServerDetail[] }>("PUT", `${url}/workloads`, selection);
      saved(data);
      setResult(selection);
      setView(null);
      setPicked([]);
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  function choose(next: Mode) {
    const additions = picked.filter((n) => !watched.includes(n));
    setPicked(next === "monitor" ? [...watched, ...additions] : additions);
    setMode(next);
    setFailure("");
  }

  return (
    <div className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button disabled={!!busy || !host.online} onClick={() => void discover()}>
          {busy === "finding" ? "Checking Docker…" : "Find containers over SSH"}
        </Button>
        {!host.online && <span>Wait for the next connector report.</span>}
      </div>
      {view &&
        (choices.length ? (
          <fieldset disabled={!!busy || !host.online} className="min-w-0 space-y-3">
            {view.canManage && available.length ? (
              <div className="flex flex-wrap gap-x-5 gap-y-2 font-medium">
                <label className="flex min-h-9 items-center gap-2">
                  <input
                    type="radio"
                    name={group}
                    checked={monitor}
                    onChange={() => choose("monitor")}
                  />
                  Monitor only
                </label>
                <label className="flex min-h-9 items-center gap-2">
                  <input
                    type="radio"
                    name={group}
                    checked={!monitor}
                    onChange={() => choose("manage")}
                  />
                  Add to connector
                </label>
              </div>
            ) : (
              <strong className="block">Monitor only</strong>
            )}
            {monitor ? (
              <p>
                Shipmate saves these names and checks{" "}
                {host.ssh?.hostMode ? "Docker state and health" : "container presence"} over SSH.
                Agents with server access can see saved workloads. No new log or action permissions.
                {!host.ssh?.hostMode && " Enable Live checks for Docker state and health."}
              </p>
            ) : (
              <p className="rounded-lg bg-amber-50 p-3 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
                Append these names to the host’s list. Existing approved actions
                {view.logs && " and owner log access"} will apply. Protected names stay protected.
                This change resets agent SSH grants. Re-enable them under Access after the next
                report.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>
                {picked.length} of {choices.length} selected
              </strong>
              <Button size="sm" onClick={() => setPicked(all ? [] : choices)}>
                {all ? "Clear selection" : "Select all"}
              </Button>
            </div>
            <div className="grid max-h-64 gap-x-4 overflow-auto overscroll-contain rounded-lg border border-slate-200 px-2 dark:border-slate-700 @xl:grid-cols-2">
              {choices.map((name) => (
                <label
                  key={name}
                  className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 py-1"
                >
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-accent-700"
                    checked={picked.includes(name)}
                    onChange={(e) =>
                      setPicked(
                        e.target.checked ? [...picked, name] : picked.filter((n) => n !== name),
                      )
                    }
                  />
                  <span className="min-w-0 break-all">
                    {name}
                    {!available.includes(name)
                      ? " · Missing"
                      : watched.includes(name)
                        ? " · Monitored"
                        : ""}
                    {host.protectedTargets.includes(name) && " · Protected"}
                  </span>
                </label>
              ))}
            </div>
            {removed > 0 && (
              <p>
                Saving will stop SSH monitoring for {removed} unchecked{" "}
                {removed === 1 ? "container" : "containers"}. Existing connector entries stay in
                place.
              </p>
            )}
            {total > 80 && (
              <ErrorText>
                Remove at least {total - 80} selections to stay within 80 workloads.
              </ErrorText>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                disabled={unchanged || total > 80 || !!busy || !host.online}
                onClick={() => void save()}
              >
                {busy === "saving"
                  ? "Saving…"
                  : !picked.length && removed
                    ? "Stop SSH monitoring"
                    : "Save selected workloads"}
              </Button>
              <span>{total} / 80 workloads</span>
            </div>
            {!view.canManage && (
              <p>
                {host.ssh?.hostMode === "terminal" && host.changes
                  ? "For approved actions, update the host connector once under Manual setup below."
                  : "For approved actions, use Manual setup below."}{" "}
                {picked.length > 0 && (
                  <button
                    type="button"
                    className="font-medium underline"
                    onClick={() => manual(picked)}
                  >
                    Use these names in manual setup
                  </button>
                )}
              </p>
            )}
          </fieldset>
        ) : (
          <p>No additional containers found. Existing connector entries stay in place.</p>
        ))}
      {result && (
        <div role="status" className="rounded-lg bg-accent-50 p-3 dark:bg-accent-950">
          {result.mode === "monitor"
            ? result.names.length
              ? "Saved SSH monitoring for " +
                result.names.length +
                (result.names.length === 1 ? " container." : " containers.")
              : "SSH monitoring list cleared. Connector workloads are unchanged."
            : pending
              ? "Saved on the host. Waiting for the connector to report all selected workloads."
              : "The connector reported all selected workloads. Re-enable agent SSH grants under Access as needed."}
        </div>
      )}
      <ErrorText>{failure}</ErrorText>
    </div>
  );
}

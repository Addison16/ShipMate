import type { ServerDetail } from "@shipmate/core";
import { type FormEvent, useState } from "react";
import { errorMessage, request } from "../api.js";
import { useCrewName, useThemeWords } from "../appearance.js";
import { href } from "../router.js";
import { NavIcon } from "./icons.js";
import { SshRepairs } from "./SshRepairs.js";
import { Badge, Button, Card, cx, ErrorText, focusRing, Muted, TextAreaField } from "./ui.js";

const heading =
  "mb-2 flex items-center gap-2 font-semibold [&>svg]:text-accent-700 dark:[&>svg]:text-accent-300";
const link = cx(
  "inline-flex items-center gap-1 rounded text-sm font-medium text-accent-700 hover:underline dark:text-accent-300",
  focusRing,
);

function Grants({ host }: { host: ServerDetail }) {
  const words = useThemeWords();
  const name = useCrewName();
  return (
    <Card>
      <h3 className={heading}>
        <NavIcon name="crew" />
        Agent access
      </h3>
      <Muted>Open an agent’s settings to change permissions, alerts or automatic repairs.</Muted>
      <ul className="my-2 divide-y divide-slate-200 dark:divide-slate-700">
        {host.agents.map((a) => (
          <li className="space-y-1.5 py-3" key={a.slug}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <a className={link} href={href(`/crew/${encodeURIComponent(a.slug)}/settings`)}>
                {name(a.name)}
                <NavIcon name="chevron" size={15} />
              </a>
              <Badge tone={a.access === "manage" ? "accent" : "neutral"}>
                {a.access === "manage" ? "Manage" : a.access === "inspect" ? "Inspect only" : "Off"}
              </Badge>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {[
                a.policy.monitor ? "Alerts on" : "Alerts off",
                a.policy.investigate ? "Auto-investigation" : "",
                a.policy.restartTargets.length
                  ? `Restart policy for ${a.policy.restartTargets.join(", ")}`
                  : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </li>
        ))}
      </ul>
      {!host.agents.some((a) => a.slug === "captain") && (
        <a className={cx(link, "mr-4")} href={href("/crew/captain/settings")}>
          {words.captain} settings
        </a>
      )}
      <a className={link} href={href("/crew")}>
        All {words.crew.toLowerCase()} <NavIcon name="chevron" size={15} />
      </a>
    </Card>
  );
}

type ServerList = { hosts: ServerDetail[] };
type Draft = { notes: string; names: string; baseline: string };
export function ServerAccess({
  host,
  saved,
}: {
  host: ServerDetail;
  saved: (data: ServerList) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const original = { notes: host.notes, names: host.protectedTargets.join(", ") };
  const baseline = JSON.stringify(original);
  const current = draft ?? { ...original, baseline };
  const conflict = current.baseline !== baseline;
  const names = [...new Set(current.names.split(/[,\s]+/).filter(Boolean))];
  const removed = host.protectedTargets.filter((n) => !names.includes(n));
  function edit(changes: Partial<Draft> | null) {
    setSuccess(false);
    setError("");
    setDraft(changes ? { ...current, ...changes } : null);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!draft || busy || conflict) return;
    if (
      removed.length &&
      !window.confirm(
        `Remove protection from ${removed.join(", ")}? Check agent permissions and automatic restarts before continuing.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      saved(
        await request<ServerList>("PUT", `/api/servers/${encodeURIComponent(host.id)}/settings`, {
          notes: current.notes,
          protectedTargets: names,
        }),
      );
      setDraft(null);
      setSuccess(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="min-w-0 space-y-4">
      {!host.native && ["docker", "unraid"].includes(host.platform) && (
        <SshRepairs key={host.id} host={host} saved={saved} />
      )}
      <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Card>
          <form onSubmit={submit}>
            <fieldset className="min-w-0 space-y-4" disabled={busy}>
              <div>
                <h3 className={heading}>
                  <NavIcon name="key" />
                  Protected workloads
                </h3>
                <Muted>
                  Block changes and automatic restarts for these names across all agents. Inspection
                  stays available.
                </Muted>
              </div>
              <TextAreaField
                label="Protected names"
                value={current.names}
                onChange={(e) => edit({ names: e.target.value })}
                rows={2}
                hint="Enter up to 80 exact names, separated by commas or new lines. You can include future workloads."
              />
              {host.online && host.targets.length > 0 && (
                <div className="flex max-h-48 flex-wrap gap-2 overflow-auto p-1 -mx-1">
                  {host.targets.map(({ name }) => {
                    const on = names.includes(name);
                    return (
                      <button
                        key={name}
                        type="button"
                        aria-pressed={on}
                        className={cx(
                          "flex max-w-full items-center gap-1 rounded-lg border px-2.5 py-2 text-sm",
                          focusRing,
                          on
                            ? "border-accent-600 bg-accent-50 text-accent-900 dark:bg-accent-950 dark:text-accent-100"
                            : "border-slate-300 dark:border-slate-600",
                        )}
                        onClick={() =>
                          edit({
                            names: (on ? names.filter((n) => n !== name) : [...names, name]).join(
                              ", ",
                            ),
                          })
                        }
                      >
                        {on ? (
                          <NavIcon name="check" size={15} />
                        ) : (
                          <span aria-hidden="true">+</span>
                        )}{" "}
                        {name}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="border-t border-slate-200 pt-4 dark:border-slate-700">
                <h3 className={heading}>
                  <NavIcon name="document" />
                  Server memory
                </h3>
                <TextAreaField
                  label="Notes for authorized agents"
                  value={current.notes}
                  onChange={(e) => edit({ notes: e.target.value })}
                  rows={5}
                  maxLength={2000}
                  placeholder="Dependencies, maintenance windows and confirmed fixes…"
                  hint={`Agents may share these notes with their model provider. Keep credentials and secrets out. ${current.notes.length}/2,000`}
                />
              </div>
              <ErrorText>
                {conflict
                  ? "Another edit was saved. Copy your draft, then reset to review the latest settings."
                  : names.length > 80
                    ? "Choose up to 80 protected workloads."
                    : error}
              </ErrorText>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!draft || busy || conflict || names.length > 80}
                >
                  {busy ? "Saving…" : "Save changes"}
                </Button>
                {draft && <Button onClick={() => edit(null)}>Reset</Button>}
                {success && (
                  <span role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
                    Settings saved.
                  </span>
                )}
              </div>
            </fieldset>
          </form>
        </Card>
        <div className="space-y-4">
          <Grants host={host} />
          {host.online && (
            <Card>
              <h3 className={heading}>
                <NavIcon name="providers" />
                Connector permissions
              </h3>
              <dl className="space-y-2 text-sm">
                {[
                  ["Changes", host.changes ? "Enabled" : "Off"],
                  ["Configuration backups", host.backups ? "Enabled" : "Off"],
                  ["Log analysis", host.logAnalysis ? "Enabled" : "Off"],
                  ["Restart allowlist", host.autoRestart.join(", ") || "None"],
                ].map(([k, v]) => (
                  <div key={k} className="flex flex-wrap justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-300">{k}</dt>
                    <dd className="font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

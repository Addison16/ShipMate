import type { ServerDetail } from "@shipmate/core";
import { useState } from "react";
import { errorMessage, request } from "../api.js";
import { useCrewName } from "../appearance.js";
import { workloadCommand } from "../lib/workload-command.js";
import { CopyCommand } from "./AddWorkloads.js";
import { Badge, Button, ErrorText, Muted, SelectField } from "./ui.js";

const modes = { off: "Standard repairs", checks: "Live checks", terminal: "Host terminal" };
type Mode = keyof typeof modes;

export function HostSshAccess({
  host,
  saved,
}: {
  host: ServerDetail;
  saved: (r: { hosts: ServerDetail[] }) => void;
}) {
  const active = host.ssh?.hostMode ?? "off";
  const displayName = useCrewName();
  const [mode, setMode] = useState<Mode>(active);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const agents = host.agents.filter((a) => a.access === "manage");
  // The picker is a draft. Only a fresh report can confirm the host saved it.
  const terminalReady = host.online && active === "terminal" && host.changes;
  const enableActions = mode === "terminal" && !host.changes;
  const needsSetup = host.online && (mode !== active || enableActions);
  const update = needsSetup
    ? workloadCommand(host, "", false, enableActions, true, undefined, mode)
    : undefined;
  const terminalAgents = agents.filter((a) => a.hostTerminal);
  async function setScope(slug: string, checks: boolean, terminal: boolean) {
    setBusy(true);
    setFailure("");
    try {
      saved(
        await request<{ hosts: ServerDetail[] }>(
          "PUT",
          `/api/servers/${encodeURIComponent(host.id)}/ssh/agents/${encodeURIComponent(slug)}`,
          { checks, terminal },
        ),
      );
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-accent-200 bg-accent-50/60 p-4 dark:border-accent-800 dark:bg-accent-950/40">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">SSH host access</h4>
        <span role="status">
          {!host.online ? (
            <Badge>Waiting for host report</Badge>
          ) : terminalReady ? (
            <Badge tone="ok">Host terminal enabled</Badge>
          ) : active === "terminal" ? (
            <Badge tone="warn">Terminal setup incomplete</Badge>
          ) : (
            <Badge tone={active === "checks" ? "accent" : "neutral"}>{modes[active]} active</Badge>
          )}
        </span>
      </div>
      <p className="break-all font-semibold">SSH login · {host.ssh?.address}</p>
      {!host.online ? (
        <Muted>
          Your SSH login is saved. Wait for the connector to report before changing access. This
          page refreshes automatically.
        </Muted>
      ) : (
        <>
          <SelectField
            label="1. Choose host access"
            value={mode}
            onChange={(e) => setMode(e.target.value as Mode)}
            hint={
              mode === "terminal"
                ? "Each command needs your approval in a direct owner chat."
                : mode === "checks"
                  ? "Read Docker inventory and disk health without running shell commands."
                  : "Use the connector’s selected workloads and approved file settings."
            }
          >
            {(["off", "checks", "terminal"] as const).map((m) => (
              <option key={m} value={m}>
                {modes[m]}
              </option>
            ))}
          </SelectField>
          {(mode === "terminal" || terminalReady) && (
            <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:text-amber-100">
              <p>
                Host terminal uses this login’s privileges. Root can change protected containers,
                read passwords or erase disks. Command output goes to your model. Review every
                command before approving.
              </p>
              {enableActions && (
                <p>
                  <strong>Workload actions are off on the connector.</strong> One command enables
                  Host terminal and approved actions for all configured workloads. Your workload
                  list stays the same.
                </p>
              )}
            </div>
          )}
          {update && (
            <div className="space-y-2">
              {update.command ? (
                <>
                  <p className="font-medium">
                    To save, run this command once in{" "}
                    {host.platform === "unraid" ? "Unraid → Terminal" : "the Docker host terminal"}{" "}
                    as the original installer.
                  </p>
                  <CopyCommand
                    primary
                    command={update.command}
                    label={
                      mode === "off"
                        ? "Copy command to restore standard repairs"
                        : enableActions
                          ? "Copy combined setup command"
                          : "Copy host access command"
                    }
                  />
                  <p>
                    This replaces the local connector script. Back up custom edits first.{" "}
                    {mode === "terminal" ? (
                      <>
                        Review the permissions and type <code>TERMINAL</code> once.
                      </>
                    ) : (
                      <>
                        Type <code>add</code> to save.
                      </>
                    )}{" "}
                    Wait for the next report{mode !== "off" && ", then choose your agents below"}.
                  </p>
                </>
              ) : (
                <ErrorText>{update.error}</ErrorText>
              )}
            </div>
          )}
          {terminalReady && !needsSetup && (
            <div role="status" className="space-y-1">
              <p className="break-words font-medium">
                {terminalAgents.length
                  ? `Can request commands · ${terminalAgents.map((a) => displayName(a.name)).join(", ")}`
                  : "Host setup complete. Choose who can request commands below."}
              </p>
              {!host.ssh?.scripts && (
                <Muted>
                  For longer scripts, update the connector in Overview → Add workloads → Manual
                  setup and connector updates.
                </Muted>
              )}
            </div>
          )}
        </>
      )}
      {((host.online && active !== "off") ||
        agents.some((a) => a.hostChecks || a.hostTerminal)) && (
        <>
          <h5 className="font-semibold">2. Choose managing agents</h5>
          <Muted>
            Each switch saves immediately. Automatic checks are optional. Recheck your choices after
            a connector configuration change.
          </Muted>
          {!agents.length && <p>Grant Manage in the agent’s settings first.</p>}
          {agents.map((a) => (
            <div key={a.slug} className="space-y-1 rounded-lg bg-white px-3 py-2 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="break-words">{displayName(a.name)}</strong>
                {(a.hostChecks || a.hostTerminal) && (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void setScope(a.slug, false, false)}
                  >
                    Revoke host access
                  </Button>
                )}
              </div>
              <label className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-accent-700"
                  checked={!!a.hostChecks}
                  disabled={busy || !host.online || active === "off"}
                  onChange={(e) =>
                    void setScope(a.slug, e.target.checked, terminalReady && !!a.hostTerminal)
                  }
                />
                Automatic Docker and disk checks
              </label>
              {terminalReady && (
                <label className="flex min-h-10 items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-accent-700"
                    checked={!!a.hostTerminal}
                    disabled={busy}
                    onChange={(e) => void setScope(a.slug, !!a.hostChecks, e.target.checked)}
                  />
                  Request terminal commands{host.ssh?.scripts ? " and scripts" : ""}
                </label>
              )}
            </div>
          ))}
          <ErrorText>{failure}</ErrorText>
          <details className="text-xs">
            <summary className="cursor-pointer font-medium">
              What do automatic checks include?
            </summary>
            <p className="mt-1">
              Docker state includes stopped containers. For a single disabled or invalid Unraid
              drive, Shipmate also requests SMART readings. Some controllers may wake a drive.
            </p>
          </details>
        </>
      )}
    </section>
  );
}

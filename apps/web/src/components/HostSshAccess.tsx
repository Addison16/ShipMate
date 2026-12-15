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
  const update = workloadCommand(host, "", false, false, true, undefined, mode);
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
        <Badge tone={host.online && active !== "off" ? "accent" : "neutral"}>
          {host.online ? `Reported by host · ${modes[active]}` : "Waiting for host report"}
        </Badge>
      </div>
      <Muted>
        Standard repairs cover selected workloads. Live checks can list all Docker names and read
        drive health. Host terminal also lets you approve Bash commands directly on this machine.
      </Muted>
      {active === "terminal" && (
        <Muted>
          {host.ssh?.scripts
            ? "This connector accepts reviewed scripts with optional plain text input."
            : "For longer scripts, update the host connector under Overview → Add workloads → Manual setup and connector updates."}{" "}
          Each command or script needs your approval in a direct chat.
        </Muted>
      )}
      <SelectField
        label="1. Choose a mode to prepare a host command"
        value={mode}
        onChange={(e) => setMode(e.target.value as Mode)}
      >
        {(["off", "checks", "terminal"] as const).map((m) => (
          <option key={m} value={m}>
            {modes[m]}
          </option>
        ))}
      </SelectField>
      {(mode === "terminal" || active === "terminal") && (
        <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <p className="break-all font-semibold">Commands run as {host.ssh?.address}.</p>
          <p>
            This trusts the paired installation with that account’s privileges. A root command can
            change protected containers, read passwords or erase disks. Command output goes to your
            model. Review every command before approving.
          </p>
          {!host.changes && (
            <p>
              <strong>Host changes are off.</strong> Enable approved workload actions in Overview →
              Add workloads before requesting terminal access.
            </p>
          )}
        </div>
      )}
      {mode !== active && (
        <div className="space-y-2">
          {mode === "terminal" && !host.changes ? null : update.command ? (
            <>
              <p role="status" className="font-medium">
                {modes[mode]} is pending. The selection resets on reload. Run the command on the
                host and wait for the reported mode to change before choosing agents.
              </p>
              <CopyCommand
                command={update.command}
                label={
                  mode === "off"
                    ? "Copy command to restore standard repairs"
                    : "Copy host access command"
                }
              />
              <p>
                Paste in the original host terminal. This updates the local connector.{" "}
                {mode === "terminal" && (
                  <>
                    Type <code>TERMINAL</code> at the warning, then{" "}
                  </>
                )}
                confirm with <code>add</code>. Wait for the next report.
                {mode !== "off" && " Then select an agent."}
              </p>
            </>
          ) : (
            <ErrorText>{update.error}</ErrorText>
          )}
        </div>
      )}
      {(active !== "off" || agents.some((a) => a.hostChecks || a.hostTerminal)) && (
        <>
          <h5 className="font-semibold">2. Choose managing agents</h5>
          <Muted>
            Check each box you want for the agent you chat with. Each change saves immediately.
            Terminal permission alone leaves automatic Docker and disk checks off. Status checks
            include stopped containers and disk slots. When one mapped Unraid drive is disabled or
            invalid, Shipmate also requests its SMART readings. Every terminal command needs your
            approval in a direct owner chat. Changes to the host configuration require new grants.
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
                  onChange={(e) => void setScope(a.slug, e.target.checked, !!a.hostTerminal)}
                />
                Automatic Docker and disk checks
              </label>
              {active === "terminal" && (
                <label className="flex min-h-10 items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-accent-700"
                    checked={!!a.hostTerminal}
                    disabled={busy || !host.online || !host.changes}
                    onChange={(e) => void setScope(a.slug, !!a.hostChecks, e.target.checked)}
                  />
                  Request terminal commands{host.ssh?.scripts ? " and scripts" : ""}
                </label>
              )}
            </div>
          ))}
          <ErrorText>{failure}</ErrorText>
          <p className="text-xs">
            To add containers, ask “Show me all unmonitored containers and request my approval to
            monitor them.” For a disk check, try “List containers outside monitoring and identify
            the Unraid disk reporting a problem. Check its SMART readings without changing
            anything.” Some disk controllers may wake a drive.
          </p>
        </>
      )}
    </section>
  );
}

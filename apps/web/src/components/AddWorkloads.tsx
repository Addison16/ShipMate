import type { ServerDetail } from "@shipmate/core";
import { useId, useState } from "react";
import { errorMessage, request } from "../api.js";
import { copyText } from "../lib/clipboard.js";
import { workloadCommand, workloadEstimate, workloadNames } from "../lib/workload-command.js";
import { NavIcon } from "./icons.js";
import { Button, ErrorText, TextAreaField } from "./ui.js";

export function CopyCommand({ command, label }: { command: string; label: string }) {
  const [copied, setCopied] = useState("");
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant={label === "Copy update command" ? "primary" : "secondary"}
        onClick={() =>
          void copyText(command).then(
            () => {
              setCopied(command);
              setFailed(false);
            },
            () => {
              setCopied("");
              setFailed(true);
            },
          )
        }
      >
        <NavIcon name={copied === command ? "check" : "document"} size={15} />
        <span aria-live="polite">{copied === command ? "Copied" : label}</span>
      </Button>
      <details className="min-w-0 grow" open={failed}>
        <summary className="cursor-pointer font-medium underline">
          {failed ? "Clipboard unavailable. Copy manually" : "Show command"}
        </summary>
        <textarea
          readOnly
          aria-label={label}
          value={command}
          onFocus={(e) => e.target.select()}
          rows={command.includes("\n") ? 7 : 2}
          className="mt-2 w-full rounded-lg bg-slate-950 p-3 font-mono text-xs text-teal-100"
        />
      </details>
    </div>
  );
}

export function AddWorkloads({ host }: { host: ServerDetail }) {
  return <Editor key={host.id} host={host} />;
}

function Editor({ host }: { host: ServerDetail }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState("");
  const picked = workloadNames(input);
  const estimate = workloadEstimate(host.targets, picked);
  async function discover() {
    setChecking(true);
    setFailure("");
    try {
      const { containers } = await request<{ containers: string[] }>(
        "POST",
        `/api/servers/${encodeURIComponent(host.id)}/ssh/discover`,
        {},
      );
      setFound(containers.filter((n) => !host.targets.some((t) => t.name === n)));
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setChecking(false);
    }
  }
  const [logs, setLogs] = useState(false);
  const [upgrade, setUpgrade] = useState(false);
  const [changes, setChanges] = useState(false);
  const id = useId();
  const docker = host.platform === "docker" || host.platform === "unraid";
  const allowLogs = docker && !host.native;
  const hasLogs = host.targets.some((t) => t.logs);
  const { command, error } = workloadCommand(
    host,
    input,
    logs && allowLogs && !hasLogs,
    changes && !host.changes,
    upgrade && !host.native,
  );
  const terminal = host.native
    ? "Linux relay terminal"
    : host.platform === "unraid"
      ? "Unraid toolbar → Terminal (>_)"
      : host.platform === "proxmox"
        ? "Proxmox node shell"
        : host.platform === "truenas"
          ? "TrueNAS host shell"
          : "Docker host terminal";
  return (
    <section className="min-w-0 space-y-3 rounded-2xl border border-accent-200 bg-accent-50/60 px-4 py-3 text-sm dark:border-accent-800 dark:bg-accent-950/40">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-lg bg-accent-100 p-2 text-accent-800 dark:bg-accent-900 dark:text-accent-200">
          <NavIcon name="lists" />
        </span>
        <div className="mr-auto min-w-0 flex-1">
          <h3 className="font-semibold">
            {host.targets.length ? "Expand monitoring" : "Add your first workload"}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {host.targets.length
              ? "Keep this connection and existing agent access."
              : "Host status only. Agents cannot see containers yet."}
            {allowLogs &&
              !host.ssh?.enabled &&
              " For automatic discovery, set up SSH under Access."}
          </p>
        </div>
        <Button aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          {open ? "Close" : "Add workloads"}
        </Button>
      </div>
      <div
        hidden={!open}
        id={id}
        className="space-y-3 border-t border-accent-200 pt-3 text-xs leading-relaxed dark:border-accent-800"
      >
        <strong className="block">Run in {terminal} as the original installer.</strong>
        {allowLogs && host.ssh?.enabled && (
          <div className="space-y-2 rounded-lg bg-white p-3 dark:bg-slate-900">
            <Button size="sm" disabled={checking || !host.online} onClick={() => void discover()}>
              {checking ? "Checking Docker…" : "Find containers over SSH"}
            </Button>
            <ErrorText>{failure}</ErrorText>
            {found &&
              (found.length ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>{found.length} outside monitoring</strong>
                    <Button
                      size="sm"
                      onClick={() =>
                        setInput(
                          found.every((n) => picked.includes(n))
                            ? picked.filter((n) => !found.includes(n)).join(", ")
                            : [...new Set([...picked, ...found])].join(", "),
                        )
                      }
                    >
                      {found.every((n) => picked.includes(n)) ? "Clear selection" : "Select all"}
                    </Button>
                  </div>
                  <div className="grid max-h-56 overflow-auto @xl:grid-cols-2">
                    {found.map((n) => (
                      <label key={n} className="flex min-h-10 items-center gap-2 break-all">
                        <input
                          type="checkbox"
                          checked={picked.includes(n)}
                          onChange={(e) =>
                            setInput(
                              (e.target.checked
                                ? [...picked, n]
                                : picked.filter((x) => x !== n)
                              ).join(", "),
                            )
                          }
                        />
                        {n}
                      </label>
                    ))}
                  </div>
                  <p>
                    Only you see this list. Run the update command below to add your selections.
                  </p>
                </>
              ) : (
                <p>No additional containers found.</p>
              ))}
          </div>
        )}
        {allowLogs && (
          <>
            <p>Need the names? Run this first to list running and stopped containers.</p>
            <CopyCommand
              command="docker --context default ps -a --format '{{.Names}}'"
              label="Copy list command"
            />
          </>
        )}
        {host.platform === "proxmox" && (
          <>
            <p>
              List this node’s VMs and LXC containers. Copy the IDs you want, including the vm: or
              ct: prefix.
            </p>
            <CopyCommand
              command={`qm list | awk '$1 ~ /^[0-9]+$/ {print "vm:" $1, $2}'\npct list | awk '$1 ~ /^[0-9]+$/ {print "ct:" $1, $NF}'`}
              label="Copy list command"
            />
          </>
        )}
        {host.platform === "truenas" && (
          <>
            <p>List installed app IDs. Copy the ones you want to monitor.</p>
            <CopyCommand
              command={`midclt call app.query | jq -r '.[].id'`}
              label="Copy list command"
            />
          </>
        )}
        {host.native && (
          <p>Find the names in Unraid’s Docker tab. The relay key needs Docker read access.</p>
        )}
        <TextAreaField
          label={docker ? "Container names" : host.platform === "proxmox" ? "Guest IDs" : "App IDs"}
          hint="Use commas or new lines. Existing entries stay in place and count toward the limit of 80."
          rows={2}
          value={input}
          spellCheck={false}
          autoCapitalize="none"
          onChange={(e) => setInput(e.target.value)}
          placeholder={host.platform === "proxmox" ? "vm:101, ct:100" : "media-test, demo"}
        />
        {picked.length > 0 && (
          <div
            role="status"
            className={estimate.total > 80 ? "font-medium text-red-700 dark:text-red-300" : ""}
          >
            <strong>Estimated total {estimate.total} / 80</strong> · {estimate.reported} reported +{" "}
            {estimate.added} new.{" "}
            {estimate.total > 80
              ? `Remove at least ${estimate.total - 80} new selections.`
              : "The host checks the full saved list, including missing workloads."}
          </div>
        )}
        {!host.native && host.connectorSha && (
          <label className="flex cursor-pointer items-start gap-2">
            <input
              type="checkbox"
              checked={upgrade}
              onChange={(e) => setUpgrade(e.target.checked)}
              className="mt-1 size-4 shrink-0 accent-accent-700"
            />
            <span>
              <strong className="block text-sm">Update the host connector</strong>Choose this after
              upgrading Shipmate for CPU, supported GPUs and Docker logs. Replaces the local script
              after a checksum and test. Keep any custom edits separately.
            </span>
          </label>
        )}
        {allowLogs && !hasLogs && (
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={logs}
              onChange={(e) => setLogs(e.target.checked)}
              className="size-4 accent-accent-700"
            />
            Allow owner log requests for all configured containers
          </label>
        )}
        {docker && !host.changes && (
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={changes}
              onChange={(e) => setChanges(e.target.checked)}
              className="size-4 accent-accent-700"
            />
            Allow approved workload actions
          </label>
        )}
        {(host.changes || changes || hasLogs || logs) && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
            {changes && (
              <p>
                Applies to all configured containers. Review existing agent access. Confirm with{" "}
                <strong>allow</strong> in the terminal before saving. Native Unraid also needs API
                update permission.
              </p>
            )}
            {host.changes && (
              <p>Approved actions can also affect new workloads. Leave out critical services.</p>
            )}
            {(hasLogs || logs) && (
              <p>Logs may contain secrets. This covers existing and new containers.</p>
            )}
          </div>
        )}
        {error &&
          (input.trim() ||
            logs ||
            changes ||
            upgrade ||
            !host.online ||
            !host.configurationCheck) && <ErrorText>{error}</ErrorText>}
        {command && (
          <>
            <CopyCommand command={command} label="Copy update command" />
            <p>
              Paste in Bash. If the check lists missing workloads, verify their names and access on
              the host. Review the full list and type <strong>add</strong> to save. Wizard installs
              restart the connector automatically. For manual installs, restart your service. Check
              the next report here.
            </p>
          </>
        )}
      </div>
    </section>
  );
}

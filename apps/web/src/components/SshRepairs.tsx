import type { ServerDetail } from "@shipmate/core";
import { useState } from "react";
import { errorMessage, request } from "../api.js";
import { useCrewName } from "../appearance.js";
import { keyCommand } from "../lib/ssh-command.js";
import { workloadCommand } from "../lib/workload-command.js";
import { CopyCommand } from "./AddWorkloads.js";
import { HostSshAccess } from "./HostSshAccess.js";
import { ProxyManager } from "./ProxyManager.js";
import {
  Badge,
  Button,
  Card,
  ErrorText,
  Muted,
  SelectField,
  TextAreaField,
  TextField,
} from "./ui.js";

function FileAccess({ host }: { host: ServerDetail }) {
  const [target, setTarget] = useState("");
  const [file, setFile] = useState("");
  const [path, setPath] = useState("");
  const [keys, setKeys] = useState("");
  const fields = keys
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  const options = host.targets.filter((t) => !t.sshOnly && !host.protectedTargets.includes(t.name));
  const { error, command } = workloadCommand(host, "", false, false, false, {
    target,
    file,
    path,
    fields,
  });
  const clear = workloadCommand(host, "", false, false, false, null).command;
  return (
    <details className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <summary className="cursor-pointer font-medium">Choose editable JSON settings</summary>
      <div className="mt-3 space-y-3">
        <Muted>
          Choose a monitored container and its host file in a mapped app data directory. Use a
          simple JSON object with one property per line. Each alias identifies one file. Reusing an
          alias replaces its permission.
        </Muted>
        <SelectField label="Container" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Select a workload</option>
          {options.map((t) => (
            <option value={t.name} key={t.name}>
              {t.name}
            </option>
          ))}
        </SelectField>
        <TextField
          label="File alias"
          placeholder="display"
          value={file}
          onChange={(e) => setFile(e.target.value)}
          autoCapitalize="none"
        />
        <TextField
          label="Host file"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          autoCapitalize="none"
          placeholder={
            host.platform === "unraid"
              ? "/mnt/user/appdata/demo/settings.json"
              : "/srv/demo/settings.json"
          }
        />
        <TextField
          label="Top-level fields, separated by commas"
          value={keys}
          onChange={(e) => setKeys(e.target.value)}
          autoCapitalize="none"
          placeholder="refreshSeconds, darkMode"
        />
        <p className="rounded-lg bg-amber-100 p-3 text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          Agents with Manage access can read these values. Never select credentials or settings that
          can run code. Each edit needs a stopped container, your approval and a local backup.
        </p>
        {command && options.some((o) => o.name === target) ? (
          <CopyCommand command={command} label="Copy file permission command" />
        ) : (
          <Muted>{error ?? "Choose an unprotected workload."}</Muted>
        )}
        {clear && (
          <details>
            <summary className="cursor-pointer">Remove all file permissions</summary>
            <CopyCommand command={clear} label="Copy removal command" />
          </details>
        )}
        <Muted>
          Review and run the command in the original host terminal. It checks the file and restarts
          the connector. Your containers keep their current state.
        </Muted>
      </div>
    </details>
  );
}

export function SshRepairs({
  host,
  saved,
}: {
  host: ServerDetail;
  saved: (r: { hosts: ServerDetail[] }) => void;
}) {
  const [address, setAddress] = useState("");
  const [username, setUsername] = useState(host.platform === "unraid" ? "root" : "");
  const [port, setPort] = useState("22");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const command = keyCommand(host);
  const ssh = host.ssh;
  const writable =
    host.changes && host.targets.some((t) => !t.sshOnly && !host.protectedTargets.includes(t.name));
  const displayName = useCrewName();
  const managers = host.agents.filter((a) => a.access === "manage").map((a) => displayName(a.name));
  async function act(action: "key" | "connect" | "forget") {
    if (
      action === "forget" &&
      !window.confirm(
        `Forget this key? Also remove the line ending in shipmate-${host.id} from the host’s authorized_keys. Existing connector permissions remain active.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const body =
        action === "connect" ? { host: address, username, port: Number(port), hostKey: key } : {};
      saved(
        await request<{ hosts: ServerDetail[] }>(
          "POST",
          `/api/servers/${encodeURIComponent(host.id)}/ssh/${action}`,
          body,
        ),
      );
      setKey("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">SSH repairs</h3>
        <Badge tone={ssh?.enabled ? "accent" : "neutral"}>
          {ssh?.enabled ? "Configured" : ssh ? "Key ready" : "Optional · off"}
        </Badge>
      </div>
      <div className="space-y-3 text-sm">
        <Muted>
          Keep the connector running for monitoring. SSH lets you discover containers and lets
          managing agents request start, stop, restart or selected file edits. You approve every
          request.
        </Muted>
        <div className="space-y-1 rounded-xl bg-slate-100 p-3 text-xs break-words dark:bg-slate-800">
          <p>
            <strong>Monitored workloads</strong> ·{" "}
            {host.online ? host.targets.map((t) => t.name).join(", ") || "Host only" : "Offline"}
          </p>
          <p>
            <strong>Manage with approval</strong> · {managers.join(", ") || "No agents"}
          </p>
          {!writable && (
            <p>
              Open <strong>Overview → Add workloads</strong> to select containers and enable
              changes. Protected names stay locked.
            </p>
          )}
        </div>
        {!ssh && (
          <>
            <p>
              First update the connector in <strong>Overview → Add workloads</strong>. Use a trusted
              private network and keep the connector folder private.
            </p>
            <Button
              variant="primary"
              disabled={busy || !host.online}
              onClick={() => void act("key")}
            >
              Create restricted SSH key
            </Button>
          </>
        )}
        {ssh && !ssh.enabled && (
          <>
            <strong className="block">1. Authorize this key on the host</strong>
            <Muted>
              Paste once in {host.platform === "unraid" ? "the Unraid web terminal" : "Bash"} as the
              connector owner. Keep SSH on your LAN or VPN.
            </Muted>
            {command ? (
              <>
                <CopyCommand command={command} label="Copy setup command" />
                <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
                  <p>
                    Look for <code>) # END SHIPMATE SSH</code> at the end, then press{" "}
                    <strong>Enter</strong> once. The long line may wrap.
                  </p>
                  <p>
                    <strong>
                      Missing the end or stuck at a blank <code>&gt;</code>?
                    </strong>{" "}
                    Press <kbd>Ctrl+C</kbd> to cancel. At the normal prompt, paste a fresh copy.
                  </p>
                </div>
                <p>
                  Review the line starting with <code>restrict,command=</code>. Type{" "}
                  <code>allow</code> only at the <strong>Type allow</strong> prompt to add this
                  login key. If it is already installed, setup skips this prompt.
                </p>
              </>
            ) : (
              <ErrorText>Check the server and key details.</ErrorText>
            )}
            <strong className="block">2. Verify the server</strong>
            <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
              <TextField
                label="Server IP or hostname"
                placeholder="tower.local"
                autoCapitalize="none"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
              <TextField
                label="Port"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
              />
            </div>
            <TextField
              label="SSH user"
              value={username}
              autoCapitalize="none"
              onChange={(e) => setUsername(e.target.value)}
            />
            <TextAreaField
              label="Public host key from the last line"
              rows={3}
              value={key}
              spellCheck={false}
              placeholder="ssh-ed25519 AAAA…"
              onChange={(e) => setKey(e.target.value)}
              hint="Copy the final ssh-ed25519 line from the terminal. Never paste a private key or password."
            />
            <Button
              variant="primary"
              disabled={
                busy || !host.online || !address || !username || !key.startsWith("ssh-ed25519 ")
              }
              onClick={() => void act("connect")}
            >
              {busy ? "Checking…" : "Test and enable SSH"}
            </Button>
          </>
        )}
        {ssh?.enabled && (
          <>
            <p className="break-all">
              <strong>{ssh.address}</strong>
            </p>
            <Muted>
              Choose Overview → Add workloads → Find containers over SSH, then Save selected
              workloads. Use the agent settings below to grant Manage access. Keep automatic
              restarts off if you want approval every time.
            </Muted>
            <HostSshAccess key={host.ssh?.hostMode ?? "off"} host={host} saved={saved} />
            {(host.ssh?.hostMode === "terminal" || host.ssh?.proxyManager) && (
              <ProxyManager key={host.id} host={host} saved={saved} />
            )}
            {writable && <FileAccess host={host} />}
          </>
        )}
        {ssh && (
          <>
            <Button size="sm" disabled={busy} onClick={() => void act("forget")}>
              Forget SSH key
            </Button>
            <p className="text-xs break-all">
              Forgetting this key clears the SSH monitoring list. Connector workloads stay in place.
              To revoke access, also remove the authorized_keys line ending in{" "}
              <code>shipmate-{host.id}</code> on the host.
            </p>
          </>
        )}
        <ErrorText>{error}</ErrorText>
      </div>
    </Card>
  );
}

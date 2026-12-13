import {
  HOST_PLATFORMS,
  type HostAccess,
  type HostDto,
  type HostPlatform,
  type MaintenancePolicy,
} from "@shipmate/core";
import { useState } from "react";
import { errorMessage, request } from "../api.js";
import { copyText } from "../lib/clipboard.js";
import { useResource } from "../lib/useResource.js";
import { MaintenanceEditor } from "./MaintenanceEditor.js";
import { ServerHelpButton } from "./ServerHelp.js";
import { Badge, Button, Card, ErrorText, Muted, SelectField, TextField } from "./ui.js";

const platforms: Record<HostPlatform, string> = {
  unraid: "Unraid",
  docker: "Docker Engine",
  proxmox: "Proxmox VE",
  truenas: "TrueNAS Apps",
};
type List = { hosts: HostDto[] };
const guide = "https://github.com/Addison16/ShipMate/blob/main/docs/server-management.md";

export function HostAccessCard({ slug }: { slug: string }) {
  const path = `/api/crew/${encodeURIComponent(slug)}/hosts`;
  const servers = useResource(() => request<List>("GET", path), [path], 15_000);
  const [name, setName] = useState("");
  const [platform, setPlatform] = useState<HostPlatform>("unraid");
  const [native, setNative] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState("");
  const [copied, setCopied] = useState(false);
  const [adding, setAdding] = useState(false);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function add() {
    const { token } = await request<{ token: string }>("POST", "/api/hosts", { name, platform });
    setConfig(
      JSON.stringify(
        {
          url: location.origin,
          token,
          platform,
          changes: false,
          targets: [],
          images: [],
          diagnostics: false,
          ...(platform === "unraid" && native
            ? {
                unraidApi: {
                  url: "https://tower.example.com/graphql",
                  keyFile: "/home/shipmate-connector/unraid.key",
                  array: false,
                },
              }
            : {
                disk: platform === "unraid" ? "/mnt/user" : "/",
                ...(["unraid", "docker"].includes(platform)
                  ? { logAnalysis: false, checkPorts: false, autoRestart: [] }
                  : {}),
              }),
        },
        null,
        2,
      ),
    );
    setCopied(false);
    setAdding(false);
    setName("");
    await servers.reload();
  }
  async function grant(host: HostDto, access: HostAccess) {
    if (
      access === "manage" &&
      !window.confirm(
        `Let ${slug} propose changes to ${host.name}? Each change requested in chat needs your approval. This resets any saved maintenance policy.`,
      )
    )
      return;
    servers.setData(await request<List>("PUT", `${path}/${host.id}`, { access }));
  }
  async function savePolicy(host: HostDto, policy: MaintenancePolicy) {
    if (
      policy.restartTargets.length &&
      !window.confirm(
        `Allow ${slug} to automatically start ${policy.restartTargets.join(", ")} on ${host.name} after a failure? They can start without a new approval. Never select critical workloads.`,
      )
    )
      return;
    servers.setData(await request<List>("PUT", `${path}/${host.id}/maintenance`, policy));
    setNotice(`Maintenance policy saved for ${host.name}.`);
  }
  async function remove(host: HostDto) {
    if (
      !window.confirm(
        `Disconnect ${host.name} for ALL agents and invalidate its token? Work already picked up may finish.`,
      )
    )
      return;
    await request("DELETE", `/api/hosts/${host.id}`);
    await servers.reload();
  }
  return (
    <Card className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Server management</h2>
        <a
          href="#/servers"
          className="ml-auto text-sm font-medium text-accent-700 hover:underline dark:text-accent-300"
        >
          Open dashboard
        </a>
        <ServerHelpButton
          platform={adding || config ? platform : servers.data?.hosts[0]?.platform}
          native={
            adding || config ? platform === "unraid" && native : servers.data?.hosts[0]?.native
          }
        />
      </div>
      <Muted>
        Give this agent access in your one-on-one web chat. Chat changes require your approval.
        Background checks and automatic starts are separate opt-ins. Changing access resets that
        policy.
      </Muted>
      <ErrorText>{error ?? servers.error}</ErrorText>
      {notice && (
        <p role="status" className="text-sm text-teal-700 dark:text-teal-300">
          {notice}
        </p>
      )}
      {servers.data?.hosts.map((host) => (
        <section
          key={host.id}
          className="rounded-lg border border-slate-200 p-3 dark:border-slate-700"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-44">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="break-all text-sm">{host.name}</strong>
                <Badge tone={host.online ? "ok" : "neutral"}>
                  {host.online ? "Online" : host.lastSeen ? "Offline" : "Awaiting connector"}
                </Badge>
              </div>
              <Muted>
                {platforms[host.platform]} {host.version}
                {host.native ? " · Native API" : ""}{" "}
                {host.online && !host.changes ? " · Read-only connector" : ""}
              </Muted>
            </div>
            <SelectField
              className="w-full sm:w-56"
              label={`Access to ${host.name}`}
              value={host.access}
              disabled={busy}
              onChange={(e) => {
                const level = e.target.value as HostAccess;
                void run(() => grant(host, level));
              }}
            >
              <option value="off">Off</option>
              <option value="inspect">Inspect only</option>
              <option value="manage">Manage with approval</option>
            </SelectField>
          </div>
          {host.access !== "off" && (
            <MaintenanceEditor
              key={host.id + JSON.stringify(host.maintenance) + host.access}
              host={host}
              busy={busy}
              save={(next) => void run(() => savePolicy(host, next))}
            />
          )}
          <details className="mt-2 text-xs">
            <summary className="cursor-pointer text-slate-600 dark:text-slate-300">
              Connector details
            </summary>
            <div className="mt-2 space-y-2 break-words">
              <p>
                Last report · {host.lastSeen ? new Date(host.lastSeen).toLocaleString() : "None"}
              </p>
              <p>Protected · {host.protectedTargets.join(", ") || "None"}</p>
              {host.backups && <p>Local configuration backups enabled</p>}
              {host.logAnalysis && <p>Local log classification enabled</p>}
              <p>Workloads · {host.targets.join(", ") || "None"}</p>
              {(host.platform === "unraid" || host.platform === "docker") && (
                <p>Launch images · {host.images.join(", ") || "None"}</p>
              )}
              {host.platform === "unraid" && (
                <p>Local diagnostics · {host.diagnostics ? "Allowed" : "Off"}</p>
              )}
              <Button
                variant="danger"
                size="sm"
                disabled={busy || !!config}
                onClick={() => void run(() => remove(host))}
              >
                Disconnect for all agents
              </Button>
            </div>
          </details>
        </section>
      ))}
      {config ? (
        <section className="space-y-2 rounded-lg bg-accent-50 p-3 dark:bg-accent-500/10">
          <h3 className="font-medium">Save this connector configuration now</h3>
          <p className="text-sm">
            This is the only copy of the token. Keep it out of chats and shared folders. Set the
            server’s reachable HTTPS URL or use HTTP on 127.0.0.1, then open Help for setup
            instructions. Changes start disabled.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await copyText(config);
                  setCopied(true);
                })
              }
            >
              {copied ? "Copied" : "Copy private JSON"}
            </Button>
            <Button
              onClick={() => {
                if (copied || window.confirm("Discard the only copy of this token?")) setConfig("");
              }}
            >
              Done
            </Button>
          </div>
        </section>
      ) : adding ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(add);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              label="Server name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={40}
              pattern="[a-z][a-z0-9\-]*"
              placeholder="tower"
              hint="Start with a lowercase letter. Use lowercase letters, numbers and hyphens."
            />
            <SelectField
              label="Platform"
              value={platform}
              onChange={(e) => setPlatform(e.target.value as HostPlatform)}
            >
              {HOST_PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {platforms[p]}
                </option>
              ))}
            </SelectField>
          </div>
          {platform === "unraid" && (
            <div>
              <SelectField
                label="Connection method"
                value={native ? "api" : "host"}
                onChange={(e) => setNative(e.target.value === "api")}
              >
                <option value="host">On Unraid · Local Docker tools</option>
                <option value="api">Native Unraid API · Remote connector</option>
              </SelectField>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                {native
                  ? "Use a dedicated API key on a trusted Linux machine. Supports inspection and approved lifecycle actions."
                  : "Run on the server for diagnostics, controlled launches, configuration backups and recovery."}{" "}
                {native && (
                  <a
                    href={guide.replace("server-management.md", "unraid-api.md")}
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    API setup ↗
                  </a>
                )}
              </p>
            </div>
          )}
          <div className="flex gap-2">
            <Button variant="primary" type="submit" disabled={busy}>
              Create connector
            </Button>
            <Button disabled={busy} onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <Button
          disabled={busy}
          onClick={() => {
            setNative(false);
            setAdding(true);
          }}
        >
          Connect a server
        </Button>
      )}
    </Card>
  );
}

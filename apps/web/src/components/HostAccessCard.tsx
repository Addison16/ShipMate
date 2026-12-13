import { HOST_PLATFORMS, type HostAccess, type HostDto, type HostPlatform } from "@shipmate/core";
import { useState } from "react";
import { errorMessage, request } from "../api.js";
import { copyText } from "../lib/clipboard.js";
import { useResource } from "../lib/useResource.js";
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState("");
  const [copied, setCopied] = useState(false);
  const [adding, setAdding] = useState(false);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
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
          disk: platform === "unraid" ? "/mnt/user" : "/",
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
        `Let ${slug} propose changes to ${host.name}? Each change still needs an owner approval.`,
      )
    )
      return;
    servers.setData(await request<List>("PUT", `${path}/${host.id}`, { access }));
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
          className="text-sm font-medium text-accent-700 underline dark:text-accent-300"
          target="_blank"
          rel="noreferrer"
          href={guide}
        >
          Setup guide ↗
        </a>
      </div>
      <Muted>
        Only in your one-on-one web chat with this agent. Full access never grants server access.
        Each change requires official documentation and your approval.
      </Muted>
      <ErrorText>{error ?? servers.error}</ErrorText>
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
                {platforms[host.platform]} {host.version}{" "}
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
          <details className="mt-2 text-xs">
            <summary className="cursor-pointer text-slate-600 dark:text-slate-300">
              Connector details
            </summary>
            <div className="mt-2 space-y-2 break-words">
              <p>
                Last report · {host.lastSeen ? new Date(host.lastSeen).toLocaleString() : "None"}
              </p>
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
            server’s reachable HTTPS URL or use HTTP on 127.0.0.1, then follow the setup guide.
            Changes start disabled.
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
        <Button disabled={busy} onClick={() => setAdding(true)}>
          Connect a server
        </Button>
      )}
    </Card>
  );
}

import type { HostAccess, HostDto, HostPlatform, MaintenancePolicy } from "@shipmate/core";
import { useState } from "react";
import { errorMessage, request } from "../api.js";
import { useResource } from "../lib/useResource.js";
import { MaintenanceEditor } from "./MaintenanceEditor.js";
import { ServerHelpButton } from "./ServerHelp.js";
import { ServerWizard } from "./ServerWizard.js";
import { Badge, Button, Card, ErrorText, Muted, SelectField } from "./ui.js";

const platforms: Record<HostPlatform, string> = {
  unraid: "Unraid",
  docker: "Docker Engine",
  proxmox: "Proxmox VE",
  truenas: "TrueNAS Apps",
};
type List = { hosts: HostDto[] };
export function HostAccessCard({ slug }: { slug: string }) {
  const path = `/api/crew/${encodeURIComponent(slug)}/hosts`;
  const servers = useResource(() => request<List>("GET", path), [path], 15_000);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
        `Disconnect ${host.name} for ALL agents and invalidate its token? Download its history first if you need a copy. This pairing will no longer be listed. Work already picked up may finish.`,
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
          platform={servers.data?.hosts[0]?.platform}
          native={servers.data?.hosts[0]?.native}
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
                disabled={busy}
                onClick={() => void run(() => remove(host))}
              >
                Disconnect for all agents
              </Button>
            </div>
          </details>
        </section>
      ))}
      <Button aria-haspopup="dialog" disabled={busy} onClick={() => setAdding(true)}>
        Connect a server
      </Button>
      {adding && (
        <ServerWizard
          slug={slug}
          existing={servers.data?.hosts.map((host) => host.name) ?? []}
          onClose={() => {
            setAdding(false);
            void servers.reload();
          }}
        />
      )}
    </Card>
  );
}

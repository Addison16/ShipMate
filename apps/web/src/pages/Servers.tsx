import type { HostPlatform, ServerDetail } from "@shipmate/core";
import { useState } from "react";
import { request } from "../api.js";
import { useApprovals } from "../approvals.js";
import { type IconName, NavIcon } from "../components/icons.js";
import { ServerAccess } from "../components/ServerAccess.js";
import { ServerHelpButton } from "../components/ServerHelp.js";
import { ServerHistory, ServerOverview } from "../components/ServerOverview.js";
import { ServerPlanner } from "../components/ServerPlanner.js";
import { ServerRack } from "../components/ServerRack.js";
import { ServerWizard } from "../components/ServerWizard.js";
import {
  Button,
  Card,
  cx,
  ErrorText,
  focusRing,
  LoadingCards,
  Page,
  PageHeader,
} from "../components/ui.js";
import { approvalPath } from "../lib/approvals.js";
import { useResource } from "../lib/useResource.js";
import { href } from "../router.js";

const platforms: Record<HostPlatform, string> = {
  unraid: "Unraid",
  docker: "Docker Engine",
  proxmox: "Proxmox VE",
  truenas: "TrueNAS Apps",
};
const setup = "https://github.com/Addison16/ShipMate/blob/main/docs/server-management.md";
const link = cx(
  "inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-accent-700 hover:underline dark:text-accent-300",
  focusRing,
);
const panel =
  "relative isolate overflow-hidden bg-linear-to-br from-[#0e2136] via-[#102945] to-[#143755] text-white";
const clock = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
type ServerList = { hosts: ServerDetail[] };

export function ServersPage() {
  const list = useResource(() => request<ServerList>("GET", "/api/servers"), [], 15_000);
  const [connecting, setConnecting] = useState(false);
  const [selected, setSelected] = useState("");
  const waiting = useApprovals().pending.filter((a) => a.serverChange);
  const hosts = list.data?.hosts ?? [];
  const host = hosts.find((h) => h.id === selected) ?? hosts[0];
  return (
    <Page wide>
      <PageHeader
        icon="servers"
        title="Servers"
        description={
          host ? (
            <>
              {hosts.filter((h) => h.online).length} of {hosts.length} online
              <span className="hidden sm:inline"> · Refreshes every 15 seconds</span>
            </>
          ) : (
            "Monitor your infrastructure and manage agent access."
          )
        }
        actions={
          <>
            <ServerHelpButton platform={host?.platform} native={host?.native} />
            <Button
              aria-label="Refresh servers"
              title="Refresh servers"
              className="max-sm:size-10 max-sm:px-0"
              onClick={() => void list.reload()}
              disabled={list.loading}
            >
              <NavIcon name="refresh" size={16} />
              <span className="hidden sm:inline">{list.loading ? "Refreshing…" : "Refresh"}</span>
            </Button>
            {host && (
              <Button
                aria-haspopup="dialog"
                aria-label="Connect a server"
                variant="primary"
                onClick={() => setConnecting(true)}
              >
                <span>
                  Connect<span className="hidden sm:inline"> a server</span>
                </span>
              </Button>
            )}
          </>
        }
      />
      <div className="@container space-y-4 [overflow-wrap:anywhere]">
        <ErrorText>{list.error}</ErrorText>
        {waiting.length > 0 && (
          <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <h2 className="mb-1 flex items-center gap-2 font-semibold">
              <NavIcon name="bell" /> Server changes waiting for review
            </h2>
            {waiting.map((a) => (
              <a
                key={a.id}
                href={href(approvalPath(a))}
                className={cx(
                  "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded py-1",
                  focusRing,
                )}
              >
                {a.summary}
                <span className="font-medium underline underline-offset-2">Review in chat</span>
              </a>
            ))}
          </section>
        )}
        {!list.data && list.loading && <LoadingCards />}
        {list.data &&
          !list.error &&
          (host ? (
            <>
              {hosts.length > 1 && (
                <nav className="flex gap-2 overflow-x-auto p-1 -mx-1" aria-label="Choose a server">
                  {hosts.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      aria-pressed={host.id === h.id}
                      onClick={() => setSelected(h.id)}
                      className={cx(
                        "flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                        focusRing,
                        host.id === h.id
                          ? "border-accent-600 bg-accent-50 text-accent-900 dark:bg-accent-950 dark:text-accent-200"
                          : "border-slate-200 bg-white hover:border-accent-400 dark:border-slate-700 dark:bg-slate-900",
                      )}
                    >
                      <span
                        className={cx(
                          "size-2 shrink-0 rounded-full",
                          h.online ? "bg-emerald-500" : "bg-slate-400",
                        )}
                      />
                      <span className="max-w-44 truncate">{h.name}</span>
                      <span className="sr-only">{h.online ? "Online" : "Offline"}</span>
                      {h.online && h.findings.some((f) => f.severity === "critical") && (
                        <span className="grid size-4 place-items-center rounded-full bg-red-100 text-xs font-bold text-red-800 dark:bg-red-900 dark:text-red-200">
                          <span aria-hidden="true">!</span>
                          <span className="sr-only">Critical issue</span>
                        </span>
                      )}
                    </button>
                  ))}
                </nav>
              )}
              <ServerView key={host.id} host={host} saved={list.setData} />
            </>
          ) : (
            <FirstServer connect={() => setConnecting(true)} />
          ))}
      </div>
      {connecting && (
        <ServerWizard
          slug="captain"
          onClose={(id) => {
            setConnecting(false);
            if (id) setSelected(id);
            void list.reload();
          }}
        />
      )}
    </Page>
  );
}

function FirstServer({ connect }: { connect: () => void }) {
  return (
    <>
      <div
        className={cx(
          panel,
          "grid items-center gap-2 rounded-2xl p-6 @xl:grid-cols-[1.3fr_1fr] @xl:p-9",
        )}
      >
        <div className="relative z-10">
          <h2 className="text-2xl font-semibold tracking-tight">Connect your first server</h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-200">
            Start with read-only checks for Unraid, Docker Engine, Proxmox VE or TrueNAS Apps. You
            choose which agents can see each server.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
            <button
              type="button"
              aria-haspopup="dialog"
              className={cx(
                "rounded-lg bg-white px-4 py-2 text-sm font-semibold text-[#102945] hover:bg-slate-100",
                focusRing,
              )}
              onClick={connect}
            >
              Connect a server
            </button>
            <a
              className={cx(
                "rounded text-sm font-medium text-white underline underline-offset-4",
                focusRing,
              )}
              href={setup}
              target="_blank"
              rel="noreferrer"
            >
              GitHub guide ↗
            </a>
          </div>
        </div>
        <div className="order-first mx-auto w-40 @xl:order-last @xl:w-full @xl:max-w-80">
          <ServerRack status="setup" />
        </div>
      </div>
      <Card>
        <ol className="grid gap-5 @2xl:grid-cols-3">
          {[
            [
              "Choose your server",
              "Select a platform and the workloads you want to see. The wizard builds a private configuration for you.",
            ],
            [
              "Run one command",
              "Paste the command in the host terminal. Enter the one-time code and check the detected version.",
            ],
            [
              "Choose an agent",
              "Select Inspect only for one agent. Permissions for every other agent stay off until you enable them.",
            ],
          ].map(([title, body], index) => (
            <li className="flex gap-3" key={title}>
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent-100 text-sm font-semibold text-accent-800 dark:bg-accent-900 dark:text-accent-100">
                {index + 1}
              </span>
              <div>
                <h3 className="font-semibold">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  {body}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}

const sections = [
  ["Overview", "health"],
  ["Apps", "sandbox"],
  ["History", "watches"],
  ["Access", "settings"],
] as const satisfies ReadonlyArray<readonly [string, IconName]>;
type Section = (typeof sections)[number][0];

function ServerView({ host, saved }: { host: ServerDetail; saved: (data: ServerList) => void }) {
  const [section, setSection] = useState<Section>("Overview");
  const [openedApps, setOpenedApps] = useState(false);
  const apps = host.platform === "unraid" || host.platform === "docker";
  return (
    <>
      <ServerSummary host={host} />
      <nav
        aria-label="Server sections"
        className="flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-900"
      >
        {sections.map(([name, icon]) =>
          name === "Apps" && !apps ? null : (
            <button
              key={name}
              type="button"
              aria-pressed={section === name}
              onClick={() => {
                if (name === "Apps") setOpenedApps(true);
                setSection(name);
              }}
              className={cx(
                "flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg px-0.5 text-xs font-medium transition @md:text-sm",
                focusRing,
                section === name
                  ? "bg-white text-accent-800 shadow-sm dark:bg-slate-700 dark:text-accent-200"
                  : "text-slate-600 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-slate-800",
              )}
            >
              <span className="hidden @md:inline">
                <NavIcon name={icon} size={17} />
              </span>
              {name === "Apps" ? (
                <>
                  <span className="@xl:hidden">Apps</span>
                  <span className="hidden @xl:inline">App planner</span>
                </>
              ) : (
                name
              )}
              {name === "Access" && <span className="sr-only @xl:not-sr-only">and notes</span>}
            </button>
          ),
        )}
      </nav>
      {section === "Overview" && (
        <ServerOverview host={host} onHistory={() => setSection("History")} />
      )}
      {section === "History" && <ServerHistory host={host} />}
      <div hidden={section !== "Access"}>
        <ServerAccess host={host} saved={saved} />
      </div>
      {apps && openedApps && (
        <div hidden={section !== "Apps"}>
          <ServerPlanner host={host} />
        </div>
      )}
    </>
  );
}

function uptime(seconds: number) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function Metric({
  label,
  value,
  percent,
  hint,
}: {
  label: string;
  value: string;
  percent?: number;
  hint?: string;
}) {
  return (
    <div className="min-w-0 space-y-1 p-3 @lg:px-5">
      <dt className="text-xs font-medium text-slate-600 dark:text-slate-300">{label}</dt>
      <dd className="text-xl font-semibold tracking-tight tabular-nums @lg:text-2xl">{value}</dd>
      {percent !== undefined ? (
        <div className="flex h-4 items-center" aria-hidden="true">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700">
            <div
              style={{ width: `${Math.max(0, Math.min(percent, 100))}%` }}
              className={cx(
                "h-full rounded-full transition-[width] duration-500",
                percent >= 95
                  ? "bg-rose-500"
                  : percent >= 85
                    ? "bg-amber-500"
                    : "bg-accent-600 dark:bg-accent-400",
              )}
            />
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-500 dark:text-slate-400">{hint ?? "No reading"}</p>
      )}
    </div>
  );
}

function ServerSummary({ host: h }: { host: ServerDetail }) {
  const issues = h.findings.filter((f) => f.severity !== "info").length;
  const memory =
    h.totalMiB && h.availableMiB !== undefined
      ? Math.round(100 * (1 - h.availableMiB / h.totalMiB))
      : undefined;
  const running = h.targets.filter((t) => t.state.toLowerCase() === "running").length;
  const pct = (n?: number) => (n === undefined ? "—" : `${Math.round(n)}%`);
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div
        className={cx(
          panel,
          "grid grid-cols-[minmax(0,1fr)_32%] items-center gap-x-2 gap-y-3 px-5 py-5 @md:min-h-40 @xl:px-7",
        )}
      >
        <div className="relative z-10 min-w-0 self-end space-y-2">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-slate-200">
            <span
              className={cx(
                "inline-flex items-center gap-2",
                h.online ? "text-emerald-200" : "text-slate-200",
              )}
            >
              <span
                className={cx(
                  "size-2 rounded-full ring-4",
                  h.online
                    ? "animate-breathe bg-emerald-300 ring-emerald-400/15"
                    : "bg-slate-400 ring-slate-400/15",
                )}
              />
              {h.online ? "Online" : h.lastSeen ? "Offline" : "Awaiting connector"}
            </span>
            <span>
              {platforms[h.platform]} {h.version}
            </span>
            {h.native && <span>Native API</span>}
          </p>
          <h2 className="text-3xl font-semibold tracking-tight @xl:text-4xl">{h.name}</h2>
        </div>
        <div className="row-start-1 col-start-2 w-[120%] justify-self-center max-w-64 @md:w-full @md:row-span-2 @md:justify-self-end">
          <ServerRack status={!h.online ? "offline" : issues ? "warning" : "online"} />
        </div>
        <p className="col-span-2 self-start flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-relaxed text-slate-200 @md:col-span-1">
          {h.online && issues > 0 && (
            <span className="rounded-md border border-amber-300/20 bg-amber-300/10 px-2 py-0.5 font-medium text-amber-200">
              {issues} {issues === 1 ? "issue" : "issues"} flagged
            </span>
          )}
          {h.online && <span>{h.changes ? "Changes enabled" : "Read-only connector"}</span>}
          {h.online && h.uptimeSeconds !== undefined && (
            <span>Uptime {uptime(h.uptimeSeconds)}</span>
          )}
          {h.lastSeen && (
            <span>
              Last report <time dateTime={h.lastSeen}>{clock.format(new Date(h.lastSeen))}</time>
            </span>
          )}
        </p>
      </div>
      {h.online ? (
        <dl className="grid grid-cols-2 gap-px bg-slate-200 [&>div]:bg-white @xl:grid-cols-4 dark:bg-slate-700 dark:[&>div]:bg-slate-900">
          <Metric label="Workloads" value={`${running} / ${h.targets.length}`} hint="Running" />
          <Metric label="Memory in use" value={pct(memory)} percent={memory} />
          <Metric label="Storage used" value={pct(h.diskUsedPercent)} percent={h.diskUsedPercent} />
          {h.cpuPercent !== undefined ? (
            <Metric label="CPU in use" value={pct(h.cpuPercent)} percent={h.cpuPercent} />
          ) : (
            <Metric
              label="System load"
              value={h.load?.toFixed(2) ?? "—"}
              hint={h.load !== undefined ? "1 minute average" : undefined}
            />
          )}
        </dl>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 text-sm">
          <p>
            {h.lastSeen
              ? "No recent report. Check the connector before making changes."
              : "Run the connector on this host to send its first report."}
          </p>
          <a href={setup} className={link} target="_blank" rel="noreferrer">
            Connector guide ↗
          </a>
        </div>
      )}
    </section>
  );
}

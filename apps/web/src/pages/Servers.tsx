import type { HostPlatform, ServerDetail } from "@shipmate/core";
import { useRef, useState } from "react";
import { request } from "../api.js";
import { useApprovals } from "../approvals.js";
import { AddWorkloads } from "../components/AddWorkloads.js";
import { type IconName, NavIcon } from "../components/icons.js";
import { ServerAccess } from "../components/ServerAccess.js";
import { ServerAlerts } from "../components/ServerAlerts.js";
import { ServerFiles } from "../components/ServerFiles.js";
import { ServerHelpButton } from "../components/ServerHelp.js";
import { ServerJournal } from "../components/ServerJournal.js";
import { ServerMetrics } from "../components/ServerMetrics.js";
import { ServerMonitoring } from "../components/ServerMonitoring.js";
import { ServerOverview } from "../components/ServerOverview.js";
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

/** `hostId` (from an alert on Today) opens that server on its open issues. */
export function ServersPage({ hostId = null }: { hostId?: string | null }) {
  const list = useResource(() => request<ServerList>("GET", "/api/servers"), [], 15_000);
  const [connecting, setConnecting] = useState(false);
  const [selected, setSelected] = useState(hostId ?? "");
  const [section, setSection] = useState<Section>(hostId ? "History" : "Overview");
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
              <ServerView
                key={host.id}
                host={host}
                hosts={hosts}
                select={setSelected}
                section={section}
                setSection={setSection}
                reload={list.reload}
                saved={list.setData}
              />
            </>
          ) : (
            <FirstServer connect={() => setConnecting(true)} />
          ))}
      </div>
      {connecting && (
        <ServerWizard
          slug="captain"
          existing={hosts.map((host) => host.name)}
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
  ["Overview", "servers"],
  ["Monitoring", "health"],
  ["Apps", "sandbox"],
  ["Files", "document"],
  ["Alerts", "bell"],
  ["History", "watches"],
  ["Access", "settings"],
] as const satisfies ReadonlyArray<readonly [string, IconName]>;
type Section = (typeof sections)[number][0];

function ServerView({
  host,
  hosts,
  select,
  section,
  setSection,
  saved,
  reload,
}: {
  host: ServerDetail;
  hosts: ServerDetail[];
  select: (id: string) => void;
  section: Section;
  setSection: (s: Section) => void;
  reload: () => Promise<void>;
  saved: (data: ServerList) => void;
}) {
  if (section === "Apps" && host.platform !== "unraid" && host.platform !== "docker")
    section = "Overview";
  const historyRef = useRef<HTMLElement>(null);
  function showHistory() {
    setSection("History");
    requestAnimationFrame(() => {
      const region = historyRef.current;
      region?.focus({ preventScroll: true });
      region?.scrollIntoView({ block: "start" });
    });
  }
  const [openedApps, setOpenedApps] = useState(section === "Apps");
  const apps = host.platform === "unraid" || host.platform === "docker";
  return (
    <>
      <ServerSummary host={host} onIssues={showHistory} />
      <nav
        aria-label="Server sections"
        className="flex flex-wrap rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-900"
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
                "flex min-h-10 grow basis-1/3 items-center justify-center gap-1.5 rounded-lg px-0.5 text-xs font-medium transition @md:text-sm @3xl:basis-0",
                apps && "@[21rem]:basis-1/4 @3xl:basis-0",
                focusRing,
                section === name
                  ? "bg-white text-accent-800 shadow-sm dark:bg-slate-700 dark:text-accent-200"
                  : "text-slate-600 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-slate-800",
              )}
            >
              <span className="hidden @md:inline @xl:hidden @4xl:inline">
                <NavIcon name={icon} size={17} />
              </span>
              {name === "Apps" ? (
                <>
                  <span className="@4xl:hidden">Apps</span>
                  <span className="hidden @4xl:inline">App planner</span>
                </>
              ) : (
                name
              )}
              {name === "Access" && <span className="sr-only @4xl:not-sr-only">and notes</span>}
            </button>
          ),
        )}
      </nav>
      {section === "Overview" && (
        <>
          <AddWorkloads host={host} saved={saved} />
          <ServerOverview host={host} onHistory={showHistory} />
        </>
      )}
      {section === "Monitoring" && (
        <ServerMonitoring
          host={host}
          hosts={hosts}
          select={select}
          reload={reload}
          history={showHistory}
        />
      )}
      {section === "Files" && <ServerFiles host={host} />}
      {section === "Alerts" && <ServerAlerts host={host} reload={reload} />}
      {section === "History" && (
        <section
          ref={historyRef}
          aria-label="Issues and repairs"
          tabIndex={-1}
          className="scroll-mt-20 space-y-4 outline-none"
        >
          <ServerJournal host={host} />
        </section>
      )}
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

function ServerSummary({ host: h, onIssues }: { host: ServerDetail; onIssues: () => void }) {
  const issues = h.findings.filter((f) => f.severity !== "info").length;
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
          {issues > 0 && (
            <button
              type="button"
              onClick={onIssues}
              className={cx(
                "inline-flex items-center gap-1.5 min-h-10 rounded-lg border border-amber-300/50 bg-amber-300/15 px-3 py-1 font-semibold text-amber-100 hover:bg-amber-300/25",
                focusRing,
              )}
            >
              <NavIcon name="health" size={16} />
              {issues} {issues === 1 ? "issue" : "issues"} flagged
              <NavIcon name="chevron" size={15} />
            </button>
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
        <ServerMetrics host={h} />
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

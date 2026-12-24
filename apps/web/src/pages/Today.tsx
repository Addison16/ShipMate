import type { ServerDetail, WatchDto } from "@shipmate/core";
import { type ReactNode, useEffect, useState } from "react";
import { api, errorMessage, request } from "../api.js";
import { useCrewName } from "../appearance.js";
import { useApprovals } from "../approvals.js";
import { useUser } from "../auth.js";
import { ApprovalCard } from "../components/ApprovalCard.js";
import { Avatar } from "../components/Avatar.js";
import { NavIcon } from "../components/icons.js";
import { TaskRow } from "../components/Tasks.js";
import {
  Badge,
  Button,
  cx,
  EmptyState,
  ErrorText,
  focusRing,
  LoadingCards,
  Page,
  PageHeader,
} from "../components/ui.js";
import { approvalPath } from "../lib/approvals.js";
import { formatTime } from "../lib/format.js";
import { openTasks } from "../lib/tasks.js";
import { lastSeen, markSeen, serverAlerts, type TodayResult, todayResults } from "../lib/today.js";
import { useResource } from "../lib/useResource.js";
import { href } from "../router.js";
import { useTasks } from "../tasks.js";
import { useServerEvents } from "../ws.js";

const FIRST_RESULTS = 6;
const FIRST_ALERTS = 5;
const textLink = cx(
  "inline-flex min-h-9 items-center rounded font-medium text-accent-800 underline underline-offset-2 dark:text-accent-300",
  focusRing,
);

/** Everything that needs a person, is running or just finished, each with its next step. */
export function TodayPage() {
  const user = useUser();
  const crewName = useCrewName();
  const approvals = useApprovals();
  const tasks = Object.values(useTasks().byId);
  const owner = user.role === "owner";
  const watches = useResource(() => api.listWatches().then((r) => r.watches));
  const crew = useResource(() => api.listCrew().then((r) => r.crew));
  const nameOf = (slug: string) => crewName(crew.data?.find((c) => c.slug === slug)?.name ?? slug);
  const servers = useResource(
    async () =>
      owner ? (await request<{ hosts: ServerDetail[] }>("GET", "/api/servers")).hosts : [],
    [owner],
    30_000,
  );
  useServerEvents((ev) => {
    if (ev.type === "watch_run") void watches.reload();
  });
  // Marks compare with the visit before this one, and stay while the page is open.
  const [seen] = useState(lastSeen);
  useEffect(() => markSeen(), []);
  const [allResults, setAllResults] = useState(false);
  const [allAlerts, setAllAlerts] = useState(false);

  const working = openTasks(tasks).sort(
    (a, b) => Number(b.status === "waiting") - Number(a.status === "waiting"),
  );
  const running = (watches.data ?? []).filter(
    (w) =>
      w.owner.id === user.id &&
      w.lastRun !== null &&
      (w.lastRun.status === "running" || w.lastRun.status === "waiting_approval"),
  );
  const results = todayResults(watches.data ?? [], tasks, user.id);
  const alerts = serverAlerts(servers.data ?? []);
  const loading = (!watches.data && watches.loading) || (!servers.data && servers.loading);
  const quiet =
    !approvals.pending.length &&
    !working.length &&
    !running.length &&
    !results.length &&
    !alerts.length;

  return (
    <Page>
      <PageHeader
        icon="today"
        title="Today"
        description={new Date().toLocaleDateString(undefined, {
          weekday: "long",
          month: "long",
          day: "numeric",
        })}
      />
      <div className="space-y-6">
        <ErrorText>{approvals.errors[""] ?? watches.error ?? servers.error}</ErrorText>

        {approvals.pending.length > 0 && (
          <Section title="Waiting for you" count={approvals.pending.length}>
            {approvals.pending.map((a) => (
              <div key={a.id}>
                <ApprovalCard approval={a} />
                <a href={href(approvalPath(a))} className={cx(textLink, "mt-1 text-sm")}>
                  {a.conversationId ? "See the chat" : "See where it came from"}
                </a>
              </div>
            ))}
          </Section>
        )}

        {alerts.length > 0 && (
          <Section title="Server alerts" count={alerts.length}>
            <Rows>
              {(allAlerts ? alerts : alerts.slice(0, FIRST_ALERTS)).map((a) => (
                <li key={a.key} className="flex items-center gap-3 px-4 py-3">
                  <span
                    aria-hidden="true"
                    className={cx(
                      "size-2.5 shrink-0 rounded-full",
                      a.critical ? "bg-red-500" : "bg-amber-500",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium break-words">
                      <span className="sr-only">{a.critical ? "Critical: " : "Warning: "}</span>
                      {a.title}
                    </p>
                    <p className="line-clamp-2 text-xs break-words text-slate-600 dark:text-slate-300">
                      {a.host} · {a.detail}
                    </p>
                  </div>
                  <a
                    href={href(`/servers/${a.hostId}`)}
                    aria-label={`Review ${a.title} on ${a.host}`}
                    className={cx(textLink, "shrink-0 text-sm")}
                  >
                    Review
                  </a>
                </li>
              ))}
            </Rows>
            {!allAlerts && alerts.length > FIRST_ALERTS && (
              <Button size="sm" onClick={() => setAllAlerts(true)}>
                Show all {alerts.length}
              </Button>
            )}
          </Section>
        )}

        {(working.length > 0 || running.length > 0) && (
          <Section title="Working now" count={working.length + running.length}>
            <Rows>
              {working.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
              {running.map((w) => (
                <RunningRoutine key={w.id} watch={w} who={nameOf(w.crewSlug)} />
              ))}
            </Rows>
          </Section>
        )}

        {results.length > 0 && (
          <Section title="Finished in the last day">
            <Rows>
              {(allResults ? results : results.slice(0, FIRST_RESULTS)).map((r) => (
                <ResultRow
                  key={r.key}
                  result={r}
                  who={r.crewName ? crewName(r.crewName) : nameOf(r.crewSlug)}
                  fresh={Date.parse(r.at) > seen}
                  onRun={() => void watches.reload()}
                />
              ))}
            </Rows>
            {!allResults && results.length > FIRST_RESULTS && (
              <Button size="sm" onClick={() => setAllResults(true)}>
                Show all {results.length}
              </Button>
            )}
          </Section>
        )}

        {quiet &&
          (loading ? (
            <LoadingCards />
          ) : (
            <EmptyState icon={<NavIcon name="check" size={22} />} title="All caught up">
              Approvals, running jobs and results show up here.
              <span className="mt-3 flex flex-wrap justify-center gap-x-5">
                <a href={href("/bridge")} className={textLink}>
                  Start a chat
                </a>
                <a href={href("/watches")} className={textLink}>
                  Schedule something
                </a>
              </span>
            </EmptyState>
          ))}
      </div>
    </Page>
  );
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 font-semibold">
        {title}
        {count !== undefined && <Badge>{count}</Badge>}
      </h2>
      {children}
    </section>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return (
    <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:divide-slate-800 dark:border-slate-700/80 dark:bg-slate-900">
      {children}
    </ul>
  );
}

function RunningRoutine({ watch, who }: { watch: WatchDto; who: string }) {
  const run = watch.lastRun;
  return (
    <li className="px-4 py-3">
      <a
        href={href(run?.conversationId ? `/bridge/${run.conversationId}` : `/watches/${watch.id}`)}
        className={cx("flex items-start gap-2.5 rounded-md", focusRing)}
      >
        <Avatar name={who} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{watch.name}</span>
          <span className="block truncate text-xs text-slate-600 dark:text-slate-300">
            {who}
            {run && ` · started ${formatTime(run.startedAt)}`}
          </span>
        </span>
        <Badge tone={run?.status === "waiting_approval" ? "warn" : "accent"}>
          {run?.status === "waiting_approval" ? "Needs you" : "Working"}
        </Badge>
      </a>
    </li>
  );
}

function ResultRow({
  result: r,
  who,
  fresh,
  onRun,
}: {
  result: TodayResult;
  who: string;
  fresh: boolean;
  onRun: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function again(id: string) {
    setBusy(true);
    setError(null);
    try {
      await api.runWatch(id);
      onRun();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="px-4 py-3">
      <a href={href(r.path)} className={cx("flex items-start gap-2.5 rounded-md", focusRing)}>
        <Avatar name={who} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{r.title}</span>
            {r.failed ? (
              <Badge tone="danger">Failed</Badge>
            ) : (
              fresh && <Badge tone="accent">New</Badge>
            )}
          </span>
          <span className="block text-xs text-slate-600 dark:text-slate-300">
            {who} · {formatTime(r.at)}
          </span>
          {r.text && (
            <span className="mt-1 line-clamp-2 text-sm break-words text-slate-700 dark:text-slate-200">
              {r.text}
            </span>
          )}
        </span>
      </a>
      <div className="mt-1 flex items-center gap-4 pl-8.5 text-sm">
        <a href={href(r.path)} aria-label={`Open ${r.title}`} className={textLink}>
          {r.failed ? "See what happened" : "Read and reply"}
        </a>
        {r.watchId && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            aria-label={`Run ${r.title} again`}
            onClick={() => void again(r.watchId as string)}
          >
            {busy ? "Starting…" : "Run again"}
          </Button>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

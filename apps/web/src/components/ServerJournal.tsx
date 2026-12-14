import type {
  ServerDetail,
  ServerHistoryFilter,
  ServerJournalEntry,
  ServerJournalPage,
} from "@shipmate/core";
import { useEffect, useId, useRef, useState } from "react";
import { errorMessage, request } from "../api.js";
import { useResource } from "../lib/useResource.js";
import { NavIcon } from "./icons.js";
import { Doctor } from "./ServerOverview.js";
import {
  Badge,
  Button,
  Card,
  cx,
  ErrorText,
  focusRing,
  Muted,
  SelectField,
  TextAreaField,
  TextField,
} from "./ui.js";

const monthLabel = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const when = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});
const filters = [
  ["all", "All activity"],
  ["open", "Unresolved"],
  ["cleared", "Cleared"],
  ["issues", "All issues"],
  ["repairs", "Repairs"],
] as const;

function Status({ row }: { row: ServerJournalEntry }) {
  switch (row.kind) {
    case "issue":
      return row.endedAt ? (
        <Badge tone="ok">Cleared</Badge>
      ) : (
        <Badge tone={row.severity === "critical" ? "danger" : "warn"}>
          Unresolved · {row.severity}
        </Badge>
      );
    case "escalation":
      return <Badge tone="danger">Escalated</Badge>;
    case "recovery":
      return <Badge tone="ok">Recovery</Badge>;
    case "notice":
      return <Badge tone="warn">Notification</Badge>;
    case "legacy":
      return <Badge>Imported · {row.outcome}</Badge>;
    case "note":
      return (
        <Badge tone={row.outcome === "repaired" ? "ok" : "warn"}>Owner note · {row.outcome}</Badge>
      );
    case "repair":
      return (
        <Badge
          tone={
            row.outcome === "completed" ? "accent" : row.outcome === "failed" ? "danger" : "warn"
          }
        >
          Action · {row.outcome ?? "unconfirmed"}
        </Badge>
      );
  }
}

export function JournalRows({
  rows,
  onIssue,
  timeline = false,
}: {
  rows: ServerJournalEntry[];
  onIssue?: ((id: string) => void) | undefined;
  timeline?: boolean;
}) {
  return (
    <ol>
      {rows.map((row, i) => (
        <li key={row.id}>
          {rows[i - 1]?.at.slice(0, 7) !== row.at.slice(0, 7) && (
            <h4 className="mb-1 mt-4 flex items-center gap-3 rounded-lg bg-slate-100 px-3 py-2 font-semibold text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              <NavIcon name="watches" size={16} />
              {monthLabel.format(new Date(row.at))}
            </h4>
          )}
          <article className="flex gap-3 border-b border-slate-200 px-1 py-4 text-sm dark:border-slate-700">
            <span
              className={cx(
                "hidden @md:grid size-9 shrink-0 place-items-center rounded-xl",
                row.kind === "recovery" || (!timeline && row.endedAt && row.kind === "issue")
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                  : row.kind === "issue" || row.kind === "escalation"
                    ? "bg-amber-50 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                    : "bg-accent-600/10 text-accent-700 dark:text-accent-300",
              )}
            >
              <NavIcon
                name={
                  row.kind === "note"
                    ? "pencil"
                    : row.kind === "repair"
                      ? "settings"
                      : row.kind === "recovery"
                        ? "check"
                        : "health"
                }
              />
            </span>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {timeline && row.kind === "issue" ? (
                  <Badge tone="warn">First flagged</Badge>
                ) : (
                  <Status row={row} />
                )}
                {row.target && (
                  <span className="font-medium [overflow-wrap:anywhere]">
                    {row.target === "server" ? "Server" : row.target}
                  </span>
                )}
                <time
                  className="text-xs text-slate-500 @xl:ml-auto dark:text-slate-400"
                  dateTime={row.at}
                >
                  {when.format(new Date(row.at))}
                </time>
              </div>
              <p className="whitespace-pre-wrap font-medium [overflow-wrap:anywhere]">
                {row.summary}
              </p>
              {row.detail && !(timeline && row.kind === "note") && (
                <p className="leading-relaxed text-slate-600 dark:text-slate-300">{row.detail}</p>
              )}
              {row.endedAt && !(timeline && row.kind === "issue") && (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {row.kind === "issue" ? "Cleared" : "Result received"} ·{" "}
                  <time dateTime={row.endedAt}>{when.format(new Date(row.endedAt))}</time>
                </div>
              )}
              {onIssue && (row.kind === "issue" || row.issueId) && (
                <Button
                  size="sm"
                  className="min-h-9"
                  aria-haspopup="dialog"
                  onClick={() => onIssue(row.issueId ?? row.id)}
                >
                  <NavIcon name="watches" size={15} /> View timeline
                </Button>
              )}
            </div>
          </article>
        </li>
      ))}
    </ol>
  );
}

function RepairNote({
  host,
  issue,
  path,
  done,
  close,
}: {
  host: ServerDetail;
  issue: ServerJournalEntry | undefined;
  path: string;
  done: () => void;
  close: () => void;
}) {
  const [target, setTarget] = useState("server");
  const [outcome, setOutcome] = useState("follow-up");
  const [summary, setSummary] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (busy || !summary.trim()) return;
    setBusy(true);
    try {
      await request("POST", path, {
        target: issue?.target ?? target,
        issueId: issue?.id,
        outcome,
        summary: summary.trim(),
      });
      done();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <form
      className="rounded-xl border border-accent-600/30 bg-accent-600/5 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <legend className="font-semibold">Record a repair</legend>
        <div className="grid gap-3 @md:grid-cols-2">
          {issue ? (
            <div className="text-sm">
              <div className="mb-1 font-medium">Linked issue</div>
              {issue.target === "server" ? host.name : issue.target} · {issue.summary}
            </div>
          ) : (
            <SelectField
              label="Affected item"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="server">Server · {host.name}</option>
              {host.targets.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.name}
                </option>
              ))}
            </SelectField>
          )}
          <SelectField
            label="Repair outcome"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
          >
            <option value="follow-up">Needs follow-up</option>
            <option value="unresolved">Still unresolved</option>
            <option value="repaired">Repaired</option>
          </SelectField>
        </div>
        <TextAreaField
          label="What did you do?"
          rows={3}
          required
          maxLength={3000}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="Replaced a failed disk and started the rebuild. Check parity tomorrow."
          hint="Leave out passwords and tokens. Only owners can see these notes. Adding a note keeps live alerts active."
        />
        <div className="flex gap-2">
          <Button variant="primary" type="submit" disabled={!summary.trim()}>
            {busy ? "Saving…" : "Save repair note"}
          </Button>
          <Button onClick={close}>Cancel</Button>
        </div>
        <ErrorText>{error}</ErrorText>
      </fieldset>
    </form>
  );
}

export function ServerJournal({ host }: { host: ServerDetail }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [issueId, setIssueId] = useState("");
  const [revision, setRevision] = useState(0);
  function openIssue(id: string) {
    setIssueId(id);
    dialog.current?.showModal();
  }
  return (
    <>
      {host.findings.some((f) => f.severity !== "info") && (
        <Doctor host={host} flaggedOnly onIssue={openIssue} />
      )}
      <HistoryPanel host={host} onIssue={openIssue} revision={revision} />
      <dialog
        ref={dialog}
        aria-label="Issue timeline"
        onClose={() => setIssueId("")}
        className="m-auto w-[min(43rem,94vw)] max-h-[90dvh] rounded-2xl bg-slate-100 p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/50 open:flex open:flex-col dark:bg-slate-950 dark:text-slate-100"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 bg-[#102945] px-4 py-3 text-white">
          <h2 className="flex items-center gap-2 font-semibold">
            <NavIcon name="watches" /> Issue timeline
          </h2>
          <Button
            variant="ghost"
            className="text-white! hover:bg-white/15!"
            onClick={() => dialog.current?.close()}
          >
            Close
          </Button>
        </div>
        {issueId && (
          <div className="@container min-h-0 overflow-y-auto overscroll-contain p-2 [overflow-wrap:anywhere]">
            <HistoryPanel
              host={host}
              key={issueId}
              issueId={issueId}
              onSave={() => setRevision((v) => v + 1)}
            />
          </div>
        )}
      </dialog>
    </>
  );
}

function HistoryPanel({
  host,
  issueId,
  onIssue,
  revision,
  onSave,
}: {
  host: ServerDetail;
  issueId?: string;
  onIssue?: (id: string) => void;
  revision?: number;
  onSave?: () => void;
}) {
  const heading = useId();
  const path = `/api/servers/${encodeURIComponent(host.id)}/history`;
  const [filter, setFilter] = useState<ServerHistoryFilter>("all");
  const [month, setMonth] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [writing, setWriting] = useState(false);
  const [message, setMessage] = useState("");
  const [pages, setPages] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const params = new URLSearchParams({ filter, ...(month ? { month } : {}), ...(q ? { q } : {}) });
  if (issueId) params.set("issueId", issueId);
  const exportParams = new URLSearchParams(params);
  if (!issueId) exportParams.set("q", search.trim());
  const download = `${path}/download?${exportParams}`;
  const before = pages.at(-1);
  if (before) params.set("before", before);
  const url = `${path}?${params}`;
  const history = useResource(
    () => request<ServerJournalPage>("GET", url),
    [url, version, revision],
    before ? 0 : 15000,
  );
  useEffect(() => {
    if (search.trim() === q) return;
    const timer = setTimeout(() => {
      setQ(search.trim());
      setPages([]);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, q]);
  function reset() {
    setFilter("all");
    setMonth("");
    setSearch("");
    setQ("");
    setPages([]);
  }
  function navigate(next: string | null) {
    setPages((prev) => (next ? [...prev, next] : prev.slice(0, -1)));
    document.getElementById(heading)?.scrollIntoView({ block: "start" });
  }
  const next = history.data?.next;
  const issue = history.data?.issue;
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={heading} className="mr-auto flex scroll-mt-20 items-center gap-2 font-semibold">
          {issueId ? (
            (issue?.summary ?? "Issue details")
          ) : (
            <>
              <NavIcon name="watches" /> Issue and repair history
            </>
          )}
        </h3>
        {issue && (
          <div className="flex w-full flex-wrap items-center gap-2 text-sm">
            <Status row={issue} />
            <strong>{issue.target === "server" ? host.name : issue.target}</strong>
            <span>First flagged {when.format(new Date(issue.at))}</span>
          </div>
        )}
        <Button
          disabled={!!issueId && !issue}
          onClick={() => {
            setWriting(!writing);
            setMessage("");
          }}
          aria-expanded={writing}
        >
          <NavIcon name="pencil" size={16} />
          {writing ? "Close note" : "Add repair note"}
        </Button>
        <a
          href={download}
          download
          className={cx(
            "inline-flex items-center gap-1.5 rounded-md bg-accent-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-accent-800",
            focusRing,
          )}
        >
          <NavIcon name="download" size={16} />
          {issueId ? "Download timeline" : "Download log"}
        </a>
      </div>
      <Muted>
        {issueId
          ? "Only a later server report can confirm recovery. Repair notes and automatic starts record what was tried."
          : "Unresolved issues stay open until a report confirms they cleared. A completed action records what ran. Downloads include every matching page."}
      </Muted>
      {writing && (
        <RepairNote
          host={host}
          issue={issue}
          path={path}
          close={() => setWriting(false)}
          done={() => {
            reset();
            setWriting(false);
            setMessage("Repair note saved.");
            setVersion((v) => v + 1);
            onSave?.();
          }}
        />
      )}
      {message && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
          {message}
        </p>
      )}
      {!issueId && (
        <>
          <fieldset className="flex min-w-0 flex-wrap gap-2" aria-label="Filter history">
            {filters.map(([id, name]) => (
              <Button
                size="sm"
                className="min-h-9"
                key={id}
                aria-pressed={filter === id}
                variant={filter === id ? "primary" : "secondary"}
                onClick={() => {
                  setFilter(id);
                  setPages([]);
                }}
              >
                {name}
              </Button>
            ))}
          </fieldset>
          <div className="grid gap-3 @lg:grid-cols-[minmax(0,1fr)_12rem_auto] items-end">
            <TextField
              type="search"
              label="Search history"
              placeholder="Workload, issue or repair…"
              value={search}
              maxLength={140}
              onChange={(e) => setSearch(e.target.value)}
            />
            <TextField
              type="month"
              label="Month (UTC)"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                setPages([]);
              }}
            />
            <Button onClick={reset} disabled={!search && !month && filter === "all" && !before}>
              Reset
            </Button>
          </div>
        </>
      )}
      <ErrorText>{history.error}</ErrorText>
      {history.loading ? (
        <Muted>Loading history…</Muted>
      ) : history.data?.entries.length ? (
        <JournalRows rows={history.data.entries} onIssue={onIssue} timeline={!!issueId} />
      ) : (
        !history.error && (
          <Muted>
            {filter === "all" && !q && !month
              ? "New issues and repairs will appear here automatically."
              : "No matching records. Try another month or reset the filters."}
          </Muted>
        )
      )}
      {(before || next) && (
        <div className="flex items-center justify-between gap-2">
          <Button disabled={history.loading || !before} onClick={() => navigate(null)}>
            Newer
          </Button>
          <span className="text-xs">Page {pages.length + 1}</span>
          <Button disabled={history.loading || !next} onClick={() => next && navigate(next)}>
            Older
          </Button>
        </div>
      )}
    </Card>
  );
}

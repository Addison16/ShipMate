import type { ServerDetail, ServerWorkload } from "@shipmate/core";
import { useState } from "react";
import { errorMessage } from "../api.js";
import { copyText } from "../lib/clipboard.js";
import { ContainerControls } from "./ContainerControls.js";
import { NavIcon } from "./icons.js";
import { Investigate } from "./ServerInvestigation.js";
import { Badge, Button, Card, cx, ErrorText, focusRing, Muted, TextField } from "./ui.js";

const heading =
  "flex items-center gap-2 font-semibold [&>svg]:text-accent-700 dark:[&>svg]:text-accent-300";
const date = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function ServerOverview({ host, onHistory }: { host: ServerDetail; onHistory: () => void }) {
  if (!host.online)
    return (
      <div className="space-y-4">
        <Card className="space-y-2">
          <h3 className={heading}>
            <NavIcon name="terminal" />
            Connector checklist
          </h3>
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-slate-600 dark:text-slate-300">
            <li>
              Confirm the connector has the right Shipmate address and a private configuration file.
            </li>
            <li>
              Run the connector with <code>--check</code> on the host. Verify the version and
              workload names locally.
            </li>
            <li>
              Start a single connector process and wait for a fresh report. Keep the token out of
              chat.
            </li>
          </ol>
        </Card>
        {host.history.length > 0 && <ServerHistory host={host} onHistory={onHistory} />}
      </div>
    );
  return (
    <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div className="space-y-4 @3xl:col-start-2 @3xl:row-start-1">
        <Doctor host={host} />
        {host.array && (
          <Card className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={heading}>
                <NavIcon name="backup" />
                Unraid array
              </h3>
              <Badge>{host.array.state}</Badge>
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {(["missing", "disabled", "invalid"] as const).map((key) => (
                <li
                  key={key}
                  className={
                    host.array?.[key]
                      ? "font-medium text-red-700 dark:text-red-300"
                      : "text-slate-600 dark:text-slate-300"
                  }
                >
                  {host.array?.[key]} {key}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <Workloads host={host} />
      {host.history.length > 0 && (
        <div className="@3xl:col-span-2">
          <ServerHistory host={host} onHistory={onHistory} />
        </div>
      )}
    </div>
  );
}

export function Doctor({
  host,
  flaggedOnly = false,
  onIssue,
}: {
  host: ServerDetail;
  flaggedOnly?: boolean;
  onIssue?: (id: string) => void;
}) {
  const severity = { critical: 0, warning: 1, info: 2 };
  const findings = host.findings
    .filter((f) => !flaggedOnly || f.severity !== "info")
    .sort((a, b) => severity[a.severity] - severity[b.severity]);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={heading}>
          <NavIcon name="health" />
          {flaggedOnly ? "Flagged issues" : "Server Doctor"}
        </h3>
        {flaggedOnly ? (
          <Badge tone="warn">{findings.length} flagged</Badge>
        ) : (
          <Badge tone={host.logAnalysis ? "accent" : "neutral"}>
            {host.logAnalysis ? "Log analysis on" : "Metrics only"}
          </Badge>
        )}
      </div>
      {findings.length ? (
        <div
          className={cx(
            "mt-3 divide-y divide-slate-200 dark:divide-slate-700",
            !flaggedOnly && "max-h-96 overflow-y-auto",
          )}
        >
          {findings.map((f, index) => (
            <details
              className="py-2 first:pt-0 last:pb-0"
              key={`${f.code}-${f.target}`}
              open={flaggedOnly || index === 0}
            >
              <summary className={cx("cursor-pointer rounded text-sm font-semibold", focusRing)}>
                <span className={flaggedOnly ? "mr-1 capitalize" : "sr-only"}>{f.severity} · </span>
                <span className="mr-2">
                  <Badge
                    tone={
                      f.severity === "critical"
                        ? "danger"
                        : f.severity === "warning"
                          ? "warn"
                          : "accent"
                    }
                  >
                    <span className="max-w-36 truncate">
                      {f.target === "server" ? host.name : f.target}
                    </span>
                  </Badge>
                </span>
                {f.title}
              </summary>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{f.evidence}</p>
              <p className="mt-2 border-l-2 border-accent-500 pl-3 text-sm leading-relaxed">
                {f.advice}
              </p>
              {f.severity !== "info" && <Investigate key={f.issueId} host={host} finding={f} />}
              {f.issueId && onIssue && (
                <Button
                  size="sm"
                  className="mt-3 min-h-9"
                  aria-haspopup="dialog"
                  onClick={() => f.issueId && onIssue(f.issueId)}
                >
                  <NavIcon name="watches" size={15} /> View timeline
                </Button>
              )}
            </details>
          ))}
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900 dark:bg-emerald-900/25 dark:text-emerald-200">
          <NavIcon name="check" />
          No issues flagged in this report.
        </div>
      )}
      {!flaggedOnly && !host.agents.some((a) => a.policy.monitor) && (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          Push alerts are off. Choose an agent in Monitoring.
        </p>
      )}
    </Card>
  );
}

function Workloads({ host }: { host: ServerDetail }) {
  const [query, setQuery] = useState("");
  const visible = host.targets.filter((t) =>
    t.name.toLowerCase().includes(query.toLowerCase().trim()),
  );
  return (
    <Card className="@3xl:col-start-1 @3xl:row-start-1">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className={heading}>
          <NavIcon name="sandbox" />
          Workloads
        </h3>
        <Badge>{host.targets.length}</Badge>
      </div>
      {(host.targets.length > 6 || query) && (
        <TextField
          label="Find a workload"
          type="search"
          className="mb-2"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div className="divide-y divide-slate-200 dark:divide-slate-700">
        {visible.map((t) => (
          <Workload key={t.name} host={host} target={t} />
        ))}
      </div>
      {!visible.length && (
        <Muted>
          {host.targets.length
            ? "No workload matches your search."
            : "No workloads reported. Check the names allowed by your connector."}
        </Muted>
      )}
    </Card>
  );
}

function Workload({ host, target: t }: { host: ServerDetail; target: ServerWorkload }) {
  const [expanded, setExpanded] = useState(false);
  const [copy, setCopy] = useState("");
  const [error, setError] = useState("");
  const blocked = host.protectedTargets.includes(t.name);
  const state = t.state.toLowerCase();
  const health = t.health?.toLowerCase();
  const problem =
    health === "unhealthy" ||
    t.oomKilled ||
    state === "dead" ||
    state === "failed" ||
    state === "crashed" ||
    state === "error" ||
    state === "restarting";
  const tone = problem
    ? "danger"
    : health === "starting"
      ? "warn"
      : state === "running"
        ? "ok"
        : "neutral";
  const rollback =
    t.rollback === "update" ? "restore the previous version" : `${t.rollback} the workload`;
  async function prompt(action: "diagnose" | "recover") {
    setCopy("");
    setError("");
    try {
      await copyText(
        `Inspect ${t.name} on ${host.name} using Server Doctor. ` +
          (action === "diagnose"
            ? "Explain what the evidence suggests and how to verify it. Keep this inspection read-only."
            : `Review the recovery point and official instructions for rolling back its last change to ${rollback}. Explain the risks and request my approval before making any changes.`),
      );
      setCopy("Paste the prompt in a chat with an authorized agent.");
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <details
      className="group py-3 last:pb-0"
      onToggle={(e) => {
        if (e.target === e.currentTarget) setExpanded(e.currentTarget.open);
      }}
    >
      <summary
        className={cx(
          "flex cursor-pointer list-none items-center gap-2 rounded text-sm [&::-webkit-details-marker]:hidden",
          focusRing,
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="font-medium">{t.name}</span>
          <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">
            {[
              blocked ? "Protected" : "",
              t.sshOnly ? "SSH · Monitor only" : "",
              health && health !== "none" ? health : "",
              t.restarts !== undefined ? `${t.restarts} restart${t.restarts === 1 ? "" : "s"}` : "",
              t.rollback ? "Recovery available" : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <Badge tone={tone}>{state}</Badge>
        <span className="transition-transform group-open:rotate-90">
          <NavIcon name="chevron" size={16} />
        </span>
      </summary>
      <div className="mt-3 space-y-2 rounded-lg bg-slate-50 p-3 text-xs leading-relaxed dark:bg-slate-800">
        {t.image && <p className="font-mono">{t.image}</p>}
        {!!t.ports?.length && <p>Host ports · {t.ports.join(", ")}</p>}
        {t.exitCode !== undefined && (
          <p>
            Exit code · {t.exitCode}
            {t.oomKilled && " · Out of memory"}
          </p>
        )}
        {t.rollback && <p>Recovery point · {rollback}</p>}
        {blocked && <p>Protected from agent changes and automatic restarts.</p>}
        {t.sshOnly ? (
          <p>
            Monitored over SSH. Edit the selection in Add workloads. Logs and controls require the
            host connector.
          </p>
        ) : (
          <ContainerControls host={host} target={t} expanded={expanded} />
        )}
        <p className="font-semibold">Agent prompts</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void prompt("diagnose")}>
            Copy diagnosis prompt
          </Button>
          {t.rollback && !blocked && host.changes && (
            <Button size="sm" onClick={() => void prompt("recover")}>
              Copy recovery prompt
            </Button>
          )}
        </div>
        {copy && <p role="status">{copy}</p>}
        <ErrorText>{error}</ErrorText>
      </div>
    </details>
  );
}

const events = {
  alert: ["Alert", "danger"],
  blocked: ["Blocked", "warn"],
  action: ["Action", "accent"],
  recovery: ["Recovery", "ok"],
} as const;

function ServerHistory({ host, onHistory }: { host: ServerDetail; onHistory: () => void }) {
  const rows = [...host.history].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3);
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className={heading}>
          <NavIcon name="watches" />
          Recent activity
        </h3>
        <Button variant="ghost" size="sm" onClick={onHistory}>
          View history <NavIcon name="chevron" size={15} />
        </Button>
      </div>
      {!rows.length && <Muted>Alerts, recoveries and changes will appear here.</Muted>}
      <ol className="divide-y divide-slate-200 dark:divide-slate-700">
        {rows.map((item) => (
          <li
            key={`${item.at}-${item.kind}-${item.summary}`}
            className="grid grid-cols-[auto_1fr] items-start gap-x-2 gap-y-1 py-3 text-sm last:pb-0 @xl:grid-cols-[6rem_1fr_auto]"
          >
            <span>
              <Badge tone={events[item.kind][1]}>{events[item.kind][0]}</Badge>
            </span>
            <time
              dateTime={item.at}
              className="self-center text-right text-xs text-slate-500 @xl:col-start-3 dark:text-slate-400"
            >
              {date.format(new Date(item.at))}
            </time>
            <span className="col-span-2 @xl:col-span-1 @xl:col-start-2 @xl:row-start-1">
              {item.summary}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

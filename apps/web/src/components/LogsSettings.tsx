import type { LogLineDto, RestartDto } from "@shipmate/core";
import { useState } from "react";
import { useUser } from "../auth.js";
import { LOG_DOWNLOAD_URL, logsApi, logText, RESTART_LABEL, restartHint } from "../lib/logs.js";
import { useResource } from "../lib/useResource.js";
import { CopyButton } from "./CopyButton.js";
import { Badge, Button, Card, cx, ErrorText, focusRing, Loading, Muted } from "./ui.js";

const LEVEL_TONE: Record<LogLineDto["level"], "neutral" | "warn" | "danger"> = {
  trace: "neutral",
  debug: "neutral",
  info: "neutral",
  warn: "warn",
  error: "danger",
  fatal: "danger",
};

function stamp(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      });
}

/** Settings → Logs (owner only): when Shipmate restarted and why, and its recent log lines. */
export function LogsSettings() {
  const user = useUser();
  if (user.role !== "owner") return null;
  return <LogsCard />;
}

function LogsCard() {
  const [problems, setProblems] = useState(true);
  const res = useResource(() => logsApi.get(problems), [problems]);
  const lines = res.data?.lines ?? [];
  const restarts = res.data?.restarts ?? [];
  return (
    <>
      <Card>
        <h2 className="text-base font-semibold">Restarts</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Each time Shipmate started, and how it stopped before that. Newest first.
        </p>
        <div className="mt-3">
          {res.loading && !res.data ? (
            <Loading lines={2} />
          ) : restarts.length === 0 ? (
            <Muted>None recorded yet.</Muted>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {restarts.slice(0, 20).map((r) => (
                <RestartRow key={r.at} restart={r} />
              ))}
            </ul>
          )}
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Recent log</h2>
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton
              text={logText(lines)}
              label="Copy these log lines"
              className="font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            />
            <a
              href={LOG_DOWNLOAD_URL}
              className={cx(
                "rounded px-1.5 py-0.5 text-xs font-medium text-accent-700 hover:underline dark:text-accent-300",
                focusRing,
              )}
            >
              Download all
            </a>
            <Button size="sm" onClick={() => void res.reload()}>
              Refresh
            </Button>
          </div>
        </div>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Keys and passwords are hidden, so it is safe to paste into a chat.
        </p>
        <fieldset className="mt-3 inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
          <legend className="sr-only">Which lines</legend>
          {[
            { value: true, label: "Problems only" },
            { value: false, label: "Everything" },
          ].map((o) => (
            <button
              key={o.label}
              type="button"
              aria-pressed={problems === o.value}
              onClick={() => setProblems(o.value)}
              className={cx(
                "rounded-md px-3 py-1.5 text-sm font-medium",
                problems === o.value
                  ? "bg-accent-600 text-white dark:bg-accent-500 dark:text-slate-950"
                  : "text-slate-700 dark:text-slate-300",
                focusRing,
              )}
            >
              {o.label}
            </button>
          ))}
        </fieldset>
        <ErrorText>{res.error}</ErrorText>
        <div className="mt-3">
          {res.loading && !res.data ? (
            <Loading />
          ) : lines.length === 0 ? (
            <Muted>{problems ? "No warnings or errors logged." : "Nothing logged yet."}</Muted>
          ) : (
            <ol className="max-h-[60vh] space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950">
              {[...lines].reverse().map((l, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: log lines have no id and never reorder
                <LogRow key={i} line={l} />
              ))}
            </ol>
          )}
        </div>
      </Card>
    </>
  );
}

function RestartRow({ restart }: { restart: RestartDto }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={restart.kind === "unexpected" ? "danger" : "neutral"}>
          {RESTART_LABEL[restart.kind]}
        </Badge>
        <time dateTime={restart.at} className="text-sm text-slate-600 dark:text-slate-300">
          {stamp(restart.at)}
        </time>
        {restart.version && (
          <span className="text-xs text-slate-500 dark:text-slate-400">v{restart.version}</span>
        )}
      </div>
      <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{restartHint(restart)}</p>
      {restart.detail && (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className={cx(
              "mt-1 rounded px-1 text-xs font-medium text-slate-600 underline underline-offset-2 dark:text-slate-300",
              focusRing,
            )}
          >
            {open ? "Hide error" : "Show error"}
          </button>
          {open && <Detail text={restart.detail} />}
        </>
      )}
    </li>
  );
}

function LogRow({ line }: { line: LogLineDto }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-md bg-white px-2 py-1.5 text-sm dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <Badge tone={LEVEL_TONE[line.level]}>{line.level}</Badge>
        <span className="text-xs text-slate-500 dark:text-slate-400">{stamp(line.time)}</span>
      </div>
      <p className="mt-0.5 break-words text-slate-800 dark:text-slate-200">{line.message}</p>
      {line.detail && (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className={cx(
              "rounded px-0.5 text-xs font-medium text-slate-600 underline underline-offset-2 dark:text-slate-300",
              focusRing,
            )}
          >
            {open ? "Less" : "More"}
          </button>
          {open && <Detail text={line.detail} />}
        </>
      )}
    </li>
  );
}

function Detail({ text }: { text: string }) {
  return (
    <pre className="mt-1 max-h-64 overflow-auto rounded border border-slate-200 bg-slate-50 p-2 font-mono text-xs whitespace-pre-wrap break-words text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
      {text}
    </pre>
  );
}

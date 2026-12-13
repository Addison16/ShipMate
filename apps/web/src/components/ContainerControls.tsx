import type { ServerDetail, ServerWorkload } from "@shipmate/core";
import { useEffect, useRef, useState } from "react";
import { ApiError, errorMessage, request } from "../api.js";
import { NavIcon } from "./icons.js";
import { Button, cx, ErrorText, focusRing } from "./ui.js";

const labels = { start: "Start", stop: "Stop", restart: "Restart" };
type Action = keyof typeof labels;
type Review = {
  planId: string;
  version: string;
  impact: string;
  evidence: { url: string; excerpt: string }[];
  expires: string;
};
type Props = { host: ServerDetail; target: ServerWorkload };
const unknown = "Outcome unknown. Check the container on the host before taking another action.";

function Lifecycle({ host, target }: Props) {
  const [busy, setBusy] = useState("");
  const [review, setReview] = useState<(Review & { action: Action }) | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const base = `/api/servers/${encodeURIComponent(host.id)}`;
  const state = target.state.toLowerCase();
  const canRestart = !host.native || host.nativeRestart;
  const actions: Action[] =
    state === "running"
      ? canRestart
        ? ["restart", "stop"]
        : ["stop"]
      : ["created", "exited", "stopped"].includes(state)
        ? ["start"]
        : [];
  const blocked = host.protectedTargets.includes(target.name)
    ? "Protected container. Power controls are locked."
    : !host.changes
      ? "Read-only connector. Open Add workloads, select “Allow approved workload actions” and confirm on the host."
      : !actions.length
        ? `No power controls are available while this container is ${state}.`
        : "";

  useEffect(() => {
    if (!review) return;
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "nearest" });
    const timer = setTimeout(
      () => {
        setReview(null);
        setError("This review expired. Choose the action again for a fresh check.");
      },
      Math.max(0, Date.parse(review.expires) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [review]);

  async function preview(action: Action) {
    if (busy || blocked || review || !actions.includes(action)) return;
    setBusy("Checking official documentation…");
    setError("");
    setStatus("");
    try {
      const plan = await request<Review>(
        "POST",
        `${base}/preview`,
        { target: target.name, action },
        40_000,
      );
      if (
        !plan?.planId ||
        !plan.evidence?.length ||
        !plan.evidence.every((s) => /^https:\/\/docs\.(docker\.com|unraid\.net)\//.test(s.url)) ||
        !Number.isFinite(Date.parse(plan.expires))
      )
        throw new Error("Could not verify the official references for this action.");
      setReview({ ...plan, action });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }
  const valid =
    review && !blocked && actions.includes(review.action) && host.version === review.version;
  async function confirm() {
    if (!review || !valid || busy) return;
    setReview(null);
    setBusy(`${labels[review.action]} requested. Waiting for the connector…`);
    try {
      const result = await request<{ outcome: string }>(
        "POST",
        `${base}/confirm`,
        { planId: review.planId },
        165_000,
      );
      switch (result?.outcome) {
        case "completed":
          setStatus(
            `${labels[review.action]} completed. Check the next report for the current state.`,
          );
          break;
        case "cancelled":
          setError("Action cancelled. Check the latest report and permissions.");
          break;
        case "failed":
          setError("The connector reported a failure. Check the container on the host.");
          break;
        default:
          setError(unknown);
      }
    } catch (e) {
      setError(
        e instanceof ApiError && [400, 401, 403, 404, 409].includes(e.status)
          ? errorMessage(e)
          : unknown,
      );
    } finally {
      setBusy("");
    }
  }
  return (
    <>
      {busy && (
        <p role="status" className="font-medium text-accent-700 dark:text-accent-300">
          {busy}
        </p>
      )}
      {status && (
        <p role="status" className="font-medium text-emerald-700 dark:text-emerald-300">
          {status}
        </p>
      )}
      <ErrorText>{error}</ErrorText>
      {review ? (
        <div
          ref={panel}
          tabIndex={-1}
          className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 outline-none dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <h4 className="font-semibold">
            {labels[review.action]} {target.name} on {host.name}?
          </h4>
          <div className="text-xs">
            {host.platform === "docker" ? "Docker Engine" : "Unraid"} {review.version} · Review
            expires at {new Date(review.expires).toLocaleTimeString()}
          </div>
          <p>{review.impact}</p>
          <details className="text-xs">
            <summary
              className={cx(
                "cursor-pointer rounded font-semibold underline underline-offset-2",
                focusRing,
              )}
            >
              Official references ({review.evidence.length})
            </summary>
            {review.evidence.map(({ url, excerpt }) => (
              <div key={url} className="mt-2 space-y-1">
                <a
                  href={url}
                  className={cx("break-all underline", focusRing)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {url} ↗
                </a>
                <p>{excerpt}</p>
              </div>
            ))}
          </details>
          {!valid && (
            <ErrorText>
              Server or container details changed. Cancel this review and check the host.
            </ErrorText>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" onClick={() => setReview(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant={review.action === "start" ? "primary" : "danger"}
              disabled={!valid}
              onClick={() => void confirm()}
            >
              Confirm {review.action}
            </Button>
          </div>
        </div>
      ) : (
        !busy &&
        (blocked ? (
          <p>{blocked}</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {actions.map((action) => (
                <Button
                  size="sm"
                  className="min-h-9"
                  variant={
                    action === "stop" ? "danger" : action === "start" ? "primary" : "secondary"
                  }
                  key={action}
                  onClick={() => void preview(action)}
                >
                  {action === "restart" ? (
                    <NavIcon name="refresh" size={14} />
                  ) : (
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 16 16"
                      width="14"
                      height="14"
                      fill="currentColor"
                    >
                      <path d={action === "start" ? "M4 2L14 8L4 14Z" : "M3 3H13V13H3Z"} />
                    </svg>
                  )}
                  {labels[action]}
                </Button>
              ))}
              <span className="self-center text-slate-600 dark:text-slate-300">
                Review before applying
              </span>
            </div>
            {state === "running" && !canRestart && <p>This Unraid API does not support restart.</p>}
          </>
        ))
      )}
    </>
  );
}

// Mounted only for the currently expanded, opted-in workload. Closing the
// viewer discards the response even if the connector is still fetching it.
function Logs({ host, target }: Props) {
  const [result, setResult] = useState<"loading" | { text: string } | { error: string } | null>(
    null,
  );
  const generation = useRef(0);
  const close = () => {
    generation.current++;
    setResult(null);
  };
  async function load() {
    const current = ++generation.current;
    setResult("loading");
    try {
      const data = await request<{ text: string }>(
        "POST",
        `/api/servers/${encodeURIComponent(host.id)}/logs`,
        { target: target.name },
        40_000,
      );
      if (typeof data?.text !== "string") throw new Error("No response from the connector.");
      if (generation.current === current) setResult({ text: data.text });
    } catch (e) {
      if (generation.current === current) setResult({ error: errorMessage(e) });
    }
  }
  if (!result)
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Button size="sm" className="min-h-9" onClick={() => void load()}>
          <NavIcon name="terminal" size={15} />
          View logs
        </Button>
        <span className="text-slate-600 dark:text-slate-300">May contain sensitive data</span>
      </div>
    );
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-950 p-3 text-slate-100">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 font-semibold">
          <NavIcon name="terminal" size={15} />
          Recent Docker logs
        </h4>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={cx(
              "rounded p-1 font-medium text-teal-200 hover:underline disabled:opacity-50",
              focusRing,
            )}
            disabled={result === "loading"}
            onClick={() => void load()}
          >
            Refresh logs
          </button>
          <button
            type="button"
            className={cx(
              "rounded border border-slate-600 px-2 py-1 text-white hover:bg-slate-800",
              focusRing,
            )}
            onClick={close}
          >
            Hide and clear
          </button>
        </div>
      </div>
      <p className="mb-2 text-amber-200">
        Up to 80 recent lines. Sensitive information may remain. Keep this private.
      </p>
      {result === "loading" ? (
        <p role="status">Waiting for the connector…</p>
      ) : "error" in result ? (
        <ErrorText>{result.error}</ErrorText>
      ) : (
        <pre
          className="max-h-72 overflow-auto whitespace-pre-wrap break-all font-mono text-xs leading-relaxed text-teal-100"
          dir="ltr"
        >
          {result.text || "No recent output."}
        </pre>
      )}
    </div>
  );
}

export function ContainerControls({
  host,
  target,
  expanded = true,
}: Props & { expanded?: boolean }) {
  if (!host.online || (host.platform !== "docker" && host.platform !== "unraid")) return null;
  const key = `${host.id}/${target.name}`;
  return (
    <div
      key={key}
      className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-600 dark:bg-slate-900"
    >
      <h4 className="font-semibold">Container controls · Owner only</h4>
      <Lifecycle host={host} target={target} />
      {host.native ? (
        <p>The native Unraid API does not provide Docker logs here.</p>
      ) : target.logs === true ? (
        expanded && <Logs host={host} target={target} />
      ) : (
        <p>
          Open <strong>Add workloads</strong> to allow owner log requests, or choose{" "}
          <strong>Allow on-demand Docker logs</strong> during setup. Confirm on the host.
        </p>
      )}
    </div>
  );
}

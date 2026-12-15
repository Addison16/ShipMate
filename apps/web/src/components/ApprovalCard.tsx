import type { ApprovalDto } from "@shipmate/core";
import { type FormEvent, useId, useState } from "react";
import { useCrewName, useThemeText } from "../appearance.js";
import { useApprovals } from "../approvals.js";
import { resolutionLabel } from "../lib/approvals.js";
import { formatTime } from "../lib/format.js";
import { enterAddsLine } from "../lib/keyboard.js";
import { Button, cx, ErrorText, focusRing } from "./ui.js";

/**
 * A pending tool approval with Allow once / Always allow / Deny (or Approve / Decline for what
 * is asked every time), a crew member's question with tap-to-answer choices, or how it ended.
 */
export function ApprovalCard({ approval, compact }: { approval: ApprovalDto; compact?: boolean }) {
  const { pending, answering, resolved, errors, answer } = useApprovals();
  const crewName = useCrewName();
  const t = useThemeText();
  const who = crewName(approval.crew.name);
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const isPending = pending.some((a) => a.id === approval.id);
  const busy = answering.includes(approval.id);
  const everyTime = approval.everyTime || approval.toolName === "approve_crew_member";
  // Names such as "Bridge" may be literal container names. Keep the reviewed target exact.
  const summary = approval.serverChange ? approval.summary : t(approval.summary);

  if (approval.question) {
    // Once answered, the note the crew member leaves in the conversation shows the answer.
    return isPending ? <QuestionCard approval={approval} compact={compact} /> : null;
  }

  if (!isPending) {
    const r = resolved[approval.id];
    return (
      <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
        <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
        <span className="max-w-[80%] text-center">
          {everyTime ? (
            summary
          ) : (
            <>
              <span className="font-mono">{approval.toolName}</span> for {who}
            </>
          )}
          :{" "}
          <span
            className={cx(
              "font-medium",
              r === "deny"
                ? "text-red-700 dark:text-red-300"
                : r === "allow" || r === "always"
                  ? "text-emerald-700 dark:text-emerald-300"
                  : undefined,
            )}
          >
            {resolutionLabel(r, who, everyTime)}
          </span>
        </span>
        <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
      </div>
    );
  }

  return (
    <section
      data-server-approval={approval.serverChange ? "" : undefined}
      aria-label={`Approval needed: ${who} wants to run ${approval.toolName}`}
      className={cx(
        "rounded-lg border border-amber-300 bg-amber-50 text-sm dark:border-amber-800 dark:bg-amber-950/40",
        compact ? "p-3" : "p-4",
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium text-amber-950 dark:text-amber-100">
          {everyTime ? (
            `${who} is asking first`
          ) : (
            <>
              {who} wants to run{" "}
              <span className="font-mono text-[0.95em]">{approval.toolName}</span>
            </>
          )}
        </p>
        <time className="text-xs text-amber-800 dark:text-amber-200">
          {formatTime(approval.createdAt)}
        </time>
      </div>
      {approval.summary && (
        <p className="mt-1 break-words text-amber-900 dark:text-amber-100/90">{summary}</p>
      )}
      {approval.serverChange && (
        <div className="mt-2 space-y-2 break-words rounded-lg bg-white/60 p-3 text-sm dark:bg-slate-950/40">
          {approval.serverChange.proxy && (
            <div className="space-y-2">
              <strong className="block break-all">
                Change destination for {approval.serverChange.proxy.domain}
              </strong>
              <div className="space-y-2 rounded-lg bg-white p-3 dark:bg-slate-900">
                <div>
                  <span className="text-xs">Current destination</span>
                  <code dir="ltr" className="block break-all">
                    {approval.serverChange.proxy.scheme}://{approval.serverChange.proxy.from}:
                    {approval.serverChange.proxy.port}
                  </code>
                </div>
                <div>
                  <span className="text-xs">Proposed destination</span>
                  <code dir="ltr" className="block break-all font-bold">
                    {approval.serverChange.proxy.scheme}://{approval.serverChange.proxy.to}:
                    {approval.serverChange.proxy.port}
                  </code>
                </div>
                <p className="text-xs">
                  Keep port {approval.serverChange.proxy.port} ·{" "}
                  {approval.serverChange.proxy.certificateId
                    ? `Certificate #${approval.serverChange.proxy.certificateId}`
                    : "No certificate"}{" "}
                  · Force SSL {approval.serverChange.proxy.forceSsl ? "on" : "off"}
                </p>
                {(approval.serverChange.proxy.locations > 0 ||
                  approval.serverChange.proxy.advanced) && (
                  <p className="text-xs">
                    The default destination changes. Existing custom routes or advanced rules may
                    direct some requests elsewhere.
                  </p>
                )}
              </div>
            </div>
          )}
          {approval.serverChange.command && (
            <div className="space-y-1">
              <strong>
                {approval.serverChange.script
                  ? "Full Bash script · 120 second limit"
                  : "Full command on the server"}
              </strong>
              <pre
                dir="ltr"
                className="max-h-[40dvh] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-3 font-mono text-xs text-teal-100"
              >
                {approval.serverChange.command}
              </pre>
            </div>
          )}
          {approval.serverChange.script && (
            <div>
              <strong>Script input</strong>
              {approval.serverChange.stdin ? (
                <pre
                  dir="ltr"
                  className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-3 font-mono text-xs text-teal-100"
                >
                  {JSON.stringify(approval.serverChange.stdin)}
                </pre>
              ) : (
                <p>None</p>
              )}
            </div>
          )}
          {approval.serverChange.workloads && (
            <div>
              <strong>
                {approval.serverChange.workloads.mode === "manage"
                  ? "Add to connector"
                  : "Monitor only"}{" "}
                · {approval.serverChange.workloads.names.length} new
              </strong>
              <ul className="mt-1 max-h-52 list-inside list-disc overflow-y-auto break-all font-mono text-xs">
                {approval.serverChange.workloads.names.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="font-medium">{approval.serverChange.impact}</p>
          <p>Agent’s assessment · {approval.serverChange.reason}</p>
          <p className="text-xs font-semibold">
            Official references · Expires {formatTime(approval.serverChange.expires)}
          </p>
          {approval.serverChange.urls.map((url) => (
            <a
              key={url}
              className="block break-all text-xs underline"
              href={url}
              target="_blank"
              rel="noreferrer"
            >
              {url}
            </a>
          ))}
        </div>
      )}
      {approval.detail && (
        <div className="mt-2">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            onClick={() => setOpen((o) => !o)}
            className={cx(
              "rounded text-xs font-medium text-amber-900 underline underline-offset-2 dark:text-amber-200",
              focusRing,
            )}
          >
            {open ? "Hide details" : "More details"}
          </button>
          {open && (
            <pre
              id={detailId}
              className="mt-2 max-h-72 overflow-auto rounded border border-amber-200 bg-white p-2 font-mono text-xs whitespace-pre-wrap text-slate-800 dark:border-amber-900 dark:bg-slate-950 dark:text-slate-200"
            >
              {approval.detail}
            </pre>
          )}
        </div>
      )}
      <div
        className={cx(
          "mt-3 flex flex-wrap gap-2",
          approval.serverChange &&
            "max-md:gap-4 max-md:[&>button]:min-h-11 max-md:[&>button]:min-w-20 max-md:[&>button]:flex-1 max-md:[&>button]:text-sm",
        )}
      >
        <Button
          size="sm"
          variant="primary"
          disabled={busy}
          onClick={() => void answer(approval.id, "allow")}
        >
          {everyTime && !approval.serverChange?.proxy ? "Approve" : "Allow once"}
        </Button>
        {!everyTime && (
          <Button size="sm" disabled={busy} onClick={() => void answer(approval.id, "always")}>
            Always allow for {who}
          </Button>
        )}
        <Button
          size="sm"
          variant="danger"
          disabled={busy}
          onClick={() => void answer(approval.id, "deny")}
        >
          {everyTime ? "Decline" : "Deny"}
        </Button>
        {busy && (
          <span className="self-center text-xs text-amber-900 dark:text-amber-200">Sending…</span>
        )}
      </div>
      {errors[approval.id] && (
        <div className="mt-2">
          <ErrorText>{errors[approval.id]}</ErrorText>
        </div>
      )}
    </section>
  );
}

/** A crew member's question: tap a choice, type your own answer, or skip it. */
function QuestionCard({ approval, compact }: { approval: ApprovalDto; compact?: boolean }) {
  const { answering, errors, answer } = useApprovals();
  const who = useCrewName()(approval.crew.name);
  const [own, setOwn] = useState("");
  const ownId = useId();
  const busy = answering.includes(approval.id);
  const question = approval.question;
  if (!question) return null;

  const submitOwn = (e: FormEvent) => {
    e.preventDefault();
    const text = own.trim();
    if (text && !busy) void answer(approval.id, "allow", text);
  };

  return (
    <section
      aria-label={`${who} asks: ${question.text}`}
      className={cx(
        "animate-fade-in rounded-xl border border-accent-200 bg-accent-50/70 text-sm dark:border-accent-800 dark:bg-accent-950/30",
        compact ? "p-3" : "p-4",
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-accent-800 dark:text-accent-200">{who} asks</p>
        <time className="text-xs text-slate-600 dark:text-slate-300">
          {formatTime(approval.createdAt)}
        </time>
      </div>
      <p className="mt-1 text-[0.95rem] font-medium break-words text-slate-900 dark:text-slate-50">
        {question.text}
      </p>
      <ul className="mt-3 grid grid-cols-1 gap-2 empty:hidden">
        {question.options.map((o) => (
          <li key={o.label}>
            <button
              type="button"
              disabled={busy}
              onClick={() => void answer(approval.id, "allow", o.label)}
              className={cx(
                "flex min-h-11 w-full flex-col justify-center rounded-lg wrap-anywhere border border-slate-200 bg-white px-3.5 py-2 text-left shadow-xs transition duration-150 ease-out hover:border-accent-400 hover:bg-accent-50 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-accent-500 dark:hover:bg-slate-800",
                focusRing,
              )}
            >
              <span className="font-medium text-slate-900 dark:text-slate-100">{o.label}</span>
              {o.detail && (
                <span className="text-xs text-slate-600 dark:text-slate-300">{o.detail}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={submitOwn} className="mt-3">
        <label
          htmlFor={ownId}
          className="mb-1 block cursor-text font-medium text-slate-800 dark:text-slate-100"
        >
          Type my answer
        </label>
        <textarea
          id={ownId}
          rows={2}
          value={own}
          maxLength={2000}
          disabled={busy}
          onChange={(e) => setOwn(e.target.value)}
          onKeyDown={(e) => {
            // Match the chat composer. Touch keyboards need Enter for a new line.
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              !enterAddsLine()
            ) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          className={cx(
            "block w-full min-w-0 resize-y rounded-lg border border-control bg-white px-3 py-2 text-base text-slate-900 shadow-xs disabled:opacity-60 sm:text-sm dark:bg-slate-900 dark:text-slate-100",
            focusRing,
          )}
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => void answer(approval.id, "deny")}>
            Skip
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !own.trim()}>
            Send answer
          </Button>
        </div>
      </form>
      {busy && <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Sending…</p>}
      {errors[approval.id] && (
        <div className="mt-2">
          <ErrorText>{errors[approval.id]}</ErrorText>
        </div>
      )}
    </section>
  );
}

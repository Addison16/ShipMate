import type { ChatContextDto } from "@shipmate/core";
import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { SpeedEstimate, speedText } from "../lib/reply-speed.js";
import { href } from "../router.js";
import { useServerEvents } from "../ws.js";
import { cx, focusRing } from "./ui.js";

/** 84213 → "84K", 1_000_000 → "1M". */
export function shortTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

/** Share of the window used, 0 to 1; null when the engine does not say. */
export function contextShare(c: ChatContextDto | null): number | null {
  if (!c || c.tokens === null || !c.window) return null;
  return Math.max(0, Math.min(1, c.tokens / c.window));
}

const ENGINE_NOTE: Record<ChatContextDto["engine"], string> = {
  pi: "When it fills up, older messages get summed up to make room.",
  "claude-code": "When it fills up, Claude Code sums up older messages to make room.",
  codex: "Codex handles its own context and doesn't say how full it is.",
  cursor: "Cursor handles its own context and doesn't say how full it is.",
  gemini: "Gemini CLI handles its own context and doesn't say how full it is.",
};

/** How fast replies are written: `live` while one streams, `last` after it. */
export interface ChatSpeed {
  live: number | null;
  /** `exact` when the engine counted the tokens; otherwise a guess from the text. */
  last: { tokensPerSecond: number; exact: boolean } | null;
}

/** The chat's context and reply speed after its last reply, kept up to date as replies land. */
export function useChatContext(conversationId: string): {
  context: ChatContextDto | null;
  speed: ChatSpeed;
  clear: () => void;
} {
  const [context, setContext] = useState<ChatContextDto | null>(null);
  const [speed, setSpeed] = useState<ChatSpeed>({ live: null, last: null });
  const estimate = useRef(new SpeedEstimate());
  const shownAt = useRef(0);
  const exactThisStream = useRef(false);
  // Codex sends each message whole when it is done, so its text says nothing about speed.
  const wholeMessages = useRef(false);
  useEffect(() => {
    let live = true;
    setContext(null);
    setSpeed({ live: null, last: null });
    estimate.current = new SpeedEstimate();
    api
      .conversationContext(conversationId)
      .then((r) => {
        if (!live) return;
        setContext(r.context);
        wholeMessages.current = r.context?.engine === "codex";
        const s = r.context?.speed;
        if (s)
          setSpeed((was) => ({
            ...was,
            last: { tokensPerSecond: s.tokensPerSecond, exact: true },
          }));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [conversationId]);
  useServerEvents((ev) => {
    if (!("conversationId" in ev) || ev.conversationId !== conversationId) return;
    if (ev.type === "context") {
      setContext(ev.context);
      wholeMessages.current = ev.context.engine === "codex";
      const s = ev.context.speed;
      if (s) {
        exactThisStream.current = true;
        setSpeed((was) => ({ ...was, last: { tokensPerSecond: s.tokensPerSecond, exact: true } }));
      }
    } else if (ev.type === "stream_start") {
      estimate.current = new SpeedEstimate();
      exactThisStream.current = false;
    } else if (ev.type === "delta") {
      if (wholeMessages.current) return;
      const now = performance.now();
      estimate.current.add(ev.text, now);
      // A few updates a second is plenty to read.
      if (now - shownAt.current < 400) return;
      shownAt.current = now;
      const value = estimate.current.value();
      setSpeed((was) => (was.live === value ? was : { ...was, live: value }));
    } else if (ev.type === "stream_end") {
      const value = estimate.current.value();
      setSpeed((was) => ({
        live: null,
        last:
          exactThisStream.current || value === null
            ? was.last
            : { tokensPerSecond: value, exact: false },
      }));
    }
  });
  return {
    context,
    speed,
    clear: () => {
      setContext(null);
      setSpeed({ live: null, last: null });
    },
  };
}

/**
 * A small ring in the chat header showing how full the context is, with the reply speed beside
 * it; tap for the numbers. Each part hides until a reply has said, and for engines that do not
 * report it.
 */
export function ContextMeter({
  context,
  speed,
  onStartFresh,
  className,
}: {
  context: ChatContextDto | null;
  speed?: ChatSpeed;
  onStartFresh?: () => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const share = contextShare(context);
  const live = speed?.live ?? null;
  const last = speed?.last ?? null;
  const shown = live ?? last?.tokensPerSecond ?? null;
  // A guess from the text gets a "~"; a live number is always a guess.
  const guess = live !== null || (last !== null && !last.exact);
  if ((!context || share === null) && shown === null) return null;
  const pct = share === null ? 0 : Math.round(share * 100);
  const speedLabel =
    shown === null ? "" : `${guess ? "about " : ""}${speedText(shown)} tokens a second`;
  const label = [share === null ? "" : `Context ${pct}% full`, speedLabel]
    .filter(Boolean)
    .join(", ");
  const tone = share === null ? "ok" : share >= 0.9 ? "danger" : share >= 0.7 ? "warn" : "ok";
  const ring = {
    ok: "text-accent-600 dark:text-accent-400",
    warn: "text-amber-500 dark:text-amber-400",
    danger: "text-red-600 dark:text-red-400",
  }[tone];
  const r = 7;
  const length = 2 * Math.PI * r;

  return (
    <div ref={box} className={cx("relative shrink-0", className)}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen(!open)}
        className={cx(
          "flex h-9 items-center gap-1 rounded-md px-1.5 text-xs font-medium tabular-nums text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
          focusRing,
        )}
      >
        {shown !== null && (
          <span
            className={cx(
              "flex items-baseline gap-0.5 whitespace-nowrap",
              live !== null && "text-accent-700 dark:text-accent-300",
              share !== null && "mr-1",
            )}
          >
            {live !== null && (
              <span
                aria-hidden="true"
                className="mr-0.5 inline-block h-1.5 w-1.5 animate-pulse self-center rounded-full bg-accent-600 dark:bg-accent-400"
              />
            )}
            {guess && "~"}
            {speedText(shown)}
            <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
              tok/s
            </span>
          </span>
        )}
        {share !== null && (
          <>
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              aria-hidden="true"
              className="-rotate-90"
            >
              <circle
                cx="9"
                cy="9"
                r={r}
                fill="none"
                strokeWidth="2.5"
                className="stroke-slate-200 dark:stroke-slate-700"
              />
              <circle
                cx="9"
                cy="9"
                r={r}
                fill="none"
                strokeWidth="2.5"
                strokeLinecap="round"
                stroke="currentColor"
                strokeDasharray={`${Math.max(0.5, share * length)} ${length}`}
                className={ring}
              />
            </svg>
            <span>{pct}%</span>
          </>
        )}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={share === null ? "Reply speed" : "Context"}
          className="absolute top-full right-0 z-30 mt-1 w-64 rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-lg animate-page-in dark:border-slate-700 dark:bg-slate-900"
        >
          {context && share !== null && (
            <>
              <p className="font-medium">Context {pct}% full</p>
              <div
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"
                aria-hidden="true"
              >
                <div
                  className={cx(
                    "h-full rounded-full",
                    {
                      ok: "bg-accent-600 dark:bg-accent-500",
                      warn: "bg-amber-500 dark:bg-amber-400",
                      danger: "bg-red-600 dark:bg-red-500",
                    }[tone],
                  )}
                  style={{ width: `${Math.max(2, pct)}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                {shortTokens(context.tokens ?? 0)} of {shortTokens(context.window ?? 0)} tokens ·{" "}
                {context.crew.name}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {ENGINE_NOTE[context.engine]}
              </p>
            </>
          )}
          {shown !== null && (
            <p
              className={cx("text-xs text-slate-600 dark:text-slate-300", share !== null && "mt-2")}
            >
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {guess ? "~" : ""}
                {speedText(shown)} tokens a second
              </span>{" "}
              {live !== null ? "right now" : "last reply"}
              {guess && (
                <span className="block text-slate-500 dark:text-slate-400">
                  A guess from the text, as this engine doesn't count it.
                </span>
              )}
            </p>
          )}
          <div className="mt-3 flex items-center justify-between gap-2 text-xs">
            {onStartFresh ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onStartFresh();
                }}
                className={cx(
                  "rounded px-1 py-0.5 font-medium text-accent-700 hover:underline dark:text-accent-300",
                  focusRing,
                )}
              >
                Start fresh
              </button>
            ) : (
              <span />
            )}
            <a
              href={href("/usage")}
              className={cx(
                "rounded px-1 py-0.5 font-medium text-accent-700 hover:underline dark:text-accent-300",
                focusRing,
              )}
            >
              Usage limits
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

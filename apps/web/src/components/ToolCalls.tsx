import type { ToolCallDisplay } from "@shipmate/core";
import { useEffect, useId, useRef, useState } from "react";
import type { ToolChip } from "../lib/timeline.js";
import { toolCallSummary, toolRow } from "../lib/tool-calls.js";
import { NavIcon } from "./icons.js";
import { cx, focusRing } from "./ui.js";

const pill =
  "flex min-h-10 w-full min-w-0 items-center gap-2 rounded-full border px-3 py-1.5 text-left text-[13px] transition-colors sm:min-h-9";
const normal =
  "border-teal-200/80 bg-teal-50 hover:bg-teal-100 dark:border-teal-800/70 dark:bg-[#16313d] dark:hover:bg-[#1e414e]";
const success = "text-emerald-700 dark:text-green-400";
const pending = "text-amber-700 dark:text-amber-300";
const failure = "text-red-700 dark:text-red-300";

function CallRow({
  tool,
  selected,
  onToggle,
}: {
  tool: ToolChip;
  selected: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  const row = useRef<HTMLLIElement>(null);
  const { label, icon } = toolRow(tool);
  const status = tool.running ? "Running" : tool.isError ? "Failed" : "Done";
  const preview = (tool.preview || tool.summary).replace(
    /^(?:command|file_path|path|query|url): /i,
    "",
  );
  const reading = selected ? status : null;
  useEffect(() => {
    if (reading) row.current?.scrollIntoView({ block: "nearest" });
  }, [reading]);

  return (
    <li
      ref={row}
      className="relative pt-1.5 pl-6 before:absolute before:top-0 before:left-3.5 before:h-[26px] before:w-2.5 before:border-b before:border-l before:border-slate-300 after:absolute after:inset-y-0 after:left-3.5 after:border-l after:border-slate-300 last:after:hidden sm:before:h-6 dark:before:border-slate-700 dark:after:border-slate-700"
    >
      <button
        type="button"
        aria-expanded={selected}
        aria-controls={id}
        onClick={onToggle}
        className={cx(
          pill,
          tool.isError
            ? "border-red-200 bg-red-50 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/50 dark:hover:bg-red-950"
            : normal,
          selected && "ring-1 ring-inset ring-accent-500",
          focusRing,
        )}
      >
        <span className={cx("shrink-0", tool.running ? pending : tool.isError ? failure : success)}>
          <NavIcon name={icon} />
        </span>
        <span className="max-w-[55%] shrink-0 truncate font-semibold text-slate-900 dark:text-slate-100">
          {label}
        </span>
        <span className="min-w-0 flex-1 truncate text-slate-600 dark:text-slate-300">
          {preview}
        </span>
        <span
          className={cx(
            "shrink-0 text-xs font-medium",
            tool.running ? pending : tool.isError ? failure : "sr-only",
          )}
        >
          {status}
        </span>
      </button>
      <div id={id} hidden={!selected}>
        {selected && (
          <section
            aria-label="Call details"
            className="mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono font-medium [overflow-wrap:anywhere]">{tool.name}</p>
                <p className={cx("mt-1", tool.isError && failure)}>{status}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  row.current?.querySelector("button")?.focus();
                  onToggle();
                }}
                className={cx(
                  "min-h-8 shrink-0 rounded px-2 hover:bg-slate-100 dark:hover:bg-slate-800",
                  focusRing,
                )}
              >
                Close
              </button>
            </div>
            <div className="mt-2 max-h-[min(30dvh,16rem)] space-y-2 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
              {tool.preview && tool.preview !== tool.summary && <p>{tool.preview}</p>}
              <p>
                {tool.summary ||
                  (tool.running
                    ? "Waiting for details…"
                    : tool.isError
                      ? "Only the failure status was saved for this call. The original error is unavailable."
                      : "This call finished. Live details were not saved.")}
              </p>
            </div>
          </section>
        )}
      </div>
    </li>
  );
}

/** One disclosure per reply. Incoming calls never override a manual toggle. */
export function ToolCalls({
  tools,
  display = "collapsed",
}: {
  tools: ToolChip[];
  display?: ToolCallDisplay;
}) {
  const [expanded, setExpanded] = useState<boolean>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (expanded) group.current?.scrollIntoView({ block: "nearest" });
  }, [expanded]);
  if (display === "hidden" || !tools.length) return null;

  const open = expanded ?? display === "expanded";
  const { text, running, failed } = toolCallSummary(tools);
  return (
    <div ref={group} className="mb-2 w-full min-w-0 sm:w-[85%]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setExpanded(!open)}
        className={cx(pill, normal, "text-slate-600 dark:text-slate-300", focusRing)}
      >
        <span
          aria-hidden="true"
          className={cx(
            "grid size-4 shrink-0 place-items-center rounded-full border-[1.5px]",
            running
              ? cx("animate-spin border-r-transparent motion-reduce:animate-none", pending)
              : failed
                ? failure
                : success,
          )}
        >
          {!running && <NavIcon name={failed ? "close" : "check"} size={13} />}
        </span>
        <span className="sr-only">{open ? "Hide" : "Show"} tool calls. </span>
        <span title={text} className="min-w-0 flex-1 truncate">
          {text}
        </span>
        {running > 0 && (
          <span className={cx("shrink-0 text-xs font-medium", pending)}>{running} running</span>
        )}
        {failed > 0 && (
          <span className={cx("shrink-0 text-xs font-medium", failure)}>{failed} failed</span>
        )}
        <span
          className={cx(
            "shrink-0 transition-transform motion-reduce:transition-none",
            open ? "-rotate-90" : "rotate-90",
          )}
        >
          <NavIcon name="chevron" size={16} />
        </span>
      </button>
      <ol id={id} hidden={!open} className="max-h-[min(55dvh,32rem)] overflow-y-auto pr-0.5 pb-0.5">
        {open &&
          tools.map((tool) => (
            <CallRow
              key={tool.id}
              tool={tool}
              selected={selectedId === tool.id}
              onToggle={() => setSelectedId((current) => (current === tool.id ? null : tool.id))}
            />
          ))}
      </ol>
    </div>
  );
}

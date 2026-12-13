import { useId, useState } from "react";
import type { ToolChip } from "../lib/timeline.js";
import { cx, focusRing } from "./ui.js";

const passLabels = new Map([
  ["local_plan", "Plan"],
  ["app_research", "Research plan"],
  ["app_notes", "Design notes"],
  ["app_team", "App agents"],
  ["app_base", "Base app"],
  ["app_feature", "Feature agent"],
  ["app_check", "App check"],
  ["app_repair", "Repair"],
  ["publish_app", "App build"],
  ["expand_tools", "More tools"],
  ["answer_review", "Review"],
  ["answer_correction", "Revision"],
]);

function StatusDot({ chip }: { chip: ToolChip }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "size-1.5 shrink-0 rounded-full",
        chip.running
          ? "animate-pulse bg-amber-500 motion-reduce:animate-none"
          : chip.isError
            ? "bg-red-500"
            : "bg-emerald-500",
      )}
    />
  );
}

/** Keep recent work readable without letting a long tool loop fill the chat. */
export function ToolCalls({ tools }: { tools: ToolChip[] }) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const id = useId();
  const cutoff = Math.max(0, tools.length - 2);
  const visible = (tool: ToolChip, i: number) =>
    i >= cutoff ||
    tool.running ||
    tool.name === "app_team" ||
    tool.name === "app_notes" ||
    tool.name === "app_research";
  const earlier = tools.filter((tool, i) => !visible(tool, i));
  const recent = tools.filter(visible);
  const failures = earlier.filter((tool) => tool.isError).length;
  const selected = tools.find((tool) => tool.id === selectedId);
  const label = (tool: ToolChip) => passLabels.get(tool.name) ?? tool.name;
  const status = (tool: ToolChip) => (tool.running ? "Running" : tool.isError ? "Failed" : "Done");

  function row(tool: ToolChip) {
    return (
      <button
        key={tool.id}
        type="button"
        aria-expanded={selectedId === tool.id}
        aria-controls={`${id}-detail`}
        onClick={() => setSelectedId((current) => (current === tool.id ? null : tool.id))}
        className={cx(
          "flex min-h-8 w-full min-w-0 items-center gap-2 rounded-lg border px-2 py-1 text-left text-xs",
          tool.isError
            ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200"
            : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
          selectedId === tool.id && "ring-1 ring-inset ring-accent-500",
          focusRing,
        )}
      >
        <StatusDot chip={tool} />
        <span className="max-w-[45%] shrink-0 truncate font-mono font-medium">{label(tool)}</span>
        <span className="sr-only"> · {status(tool)} · </span>
        <span className="min-w-0 flex-1 truncate opacity-80">{tool.summary || status(tool)}</span>
        <span aria-hidden="true" className="shrink-0">
          {selectedId === tool.id ? "−" : "+"}
        </span>
      </button>
    );
  }

  if (!tools.length) return null;
  return (
    <div className="mb-1.5 w-[85%] min-w-0 space-y-1">
      {earlier.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={historyOpen}
            aria-controls={`${id}-history`}
            aria-label={`${historyOpen ? "Hide" : "Show"} ${earlier.length} earlier calls${failures ? `, ${failures} failed` : ""}`}
            onClick={() => setHistoryOpen((open) => !open)}
            className={cx(
              "flex min-h-8 max-w-full items-center gap-2 rounded-lg px-2 text-xs text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800",
              focusRing,
            )}
          >
            <span aria-hidden="true" className="flex shrink-0 items-center gap-1">
              {earlier.slice(-5).map((tool) => (
                <StatusDot key={tool.id} chip={tool} />
              ))}
            </span>
            <span className="min-w-0 truncate">{earlier.length} earlier calls</span>
            {failures > 0 && (
              <span className="shrink-0 text-red-700 dark:text-red-300">{failures} failed</span>
            )}
            <span aria-hidden="true" className="shrink-0">
              {historyOpen ? "−" : "+"}
            </span>
          </button>
          <div
            id={`${id}-history`}
            hidden={!historyOpen}
            className="max-h-56 space-y-1 overflow-y-auto overscroll-contain p-1"
          >
            {historyOpen && earlier.map(row)}
          </div>
        </>
      )}
      {recent.map(row)}
      <div id={`${id}-detail`} hidden={!selected}>
        {selected && (
          <section
            aria-label="Call details"
            className="rounded-lg border border-slate-300 bg-white p-3 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono font-medium [overflow-wrap:anywhere]">{label(selected)}</p>
                <p className={cx("mt-1", selected.isError && "text-red-700 dark:text-red-300")}>
                  {status(selected)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className={cx(
                  "min-h-8 shrink-0 rounded px-2 hover:bg-slate-100 dark:hover:bg-slate-800",
                  focusRing,
                )}
              >
                Close
              </button>
            </div>
            <p className="mt-2 max-h-64 overflow-y-auto overscroll-contain whitespace-pre-wrap [overflow-wrap:anywhere]">
              {selected.summary ||
                (selected.running
                  ? "Waiting for details…"
                  : "No details were recorded for this call.")}
            </p>
          </section>
        )}
      </div>
    </div>
  );
}

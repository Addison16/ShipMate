import { useId, useState } from "react";
import { cx, ErrorText, focusRing, Notice } from "./ui.js";

/** Why the last reply failed, with the provider's own words behind "More details". */
export function ChatError({
  message,
  detail,
  tone = "error",
  plain = false,
}: {
  message: string;
  detail: string | null;
  /** "note": something went wrong but is being taken care of (a reply picked back up). */
  tone?: "error" | "note";
  /** The detail is Shipmate's own words, not a provider's raw text, so it reads as prose. */
  plain?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  return (
    <div>
      {tone === "note" ? <Notice>{message}</Notice> : <ErrorText>{message}</ErrorText>}
      {detail && (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            onClick={() => setOpen((o) => !o)}
            className={cx(
              "mt-1 rounded px-1 text-xs font-medium text-slate-600 underline underline-offset-2 dark:text-slate-300",
              focusRing,
            )}
          >
            {open ? "Hide details" : "More details"}
          </button>
          {open && plain && (
            <p id={detailId} className="mt-1 px-1 text-xs text-slate-600 dark:text-slate-300">
              {detail}
            </p>
          )}
          {open && !plain && (
            <pre
              id={detailId}
              className="mt-1 max-h-48 overflow-auto rounded border border-slate-200 bg-slate-50 p-2 font-mono text-xs break-all whitespace-pre-wrap text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
            >
              {detail}
            </pre>
          )}
        </>
      )}
    </div>
  );
}

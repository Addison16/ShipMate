import { MAX_BACKUP_MODELS, type ModelOption } from "@shipmate/core";
import { useEffect, useState } from "react";
import type { ModelChoice } from "../lib/models.js";
import { ModelSelect } from "./ModelSelect.js";
import { Button } from "./ui.js";

/**
 * Backup models: a short list of model pickers, tried in order when the main model hits a usage
 * or rate limit. Any engine's models can be picked (a Claude plan model can back up to ChatGPT,
 * and the other way round). Rows still being picked stay on screen but are not saved.
 */
export function BackupModels({
  value,
  onChange,
  models,
  claudeCode,
  codexModels,
  cursorModels,
  geminiModels,
  disabled,
  hint,
  emptyNote,
}: {
  value: string[];
  onChange: (refs: string[]) => void;
  models: ModelOption[] | null;
  claudeCode?: boolean;
  codexModels?: ReadonlyArray<ModelChoice>;
  cursorModels?: ReadonlyArray<ModelChoice>;
  geminiModels?: ReadonlyArray<ModelChoice>;
  disabled?: boolean;
  hint?: string;
  /** Shown while there are none (e.g. which backups it uses instead). */
  emptyNote?: string;
}) {
  const [rows, setRows] = useState<string[]>(value);
  // Outside changes (a save, a revert, the file edited) replace the rows.
  useEffect(() => {
    setRows((now) => (same(now.filter(Boolean), value) ? now : value));
  }, [value]);

  const update = (next: string[]) => {
    setRows(next);
    const picked = next.filter((r) => r && !r.endsWith("/"));
    if (!same(picked, value)) onChange(picked);
  };

  return (
    <div>
      <p className="text-sm font-medium">Backup models</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
      {rows.length === 0 && emptyNote && (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{emptyNote}</p>
      )}
      <ol className="mt-2 space-y-3">
        {rows.map((ref, i) => (
          // Rows only change at the end or by removal; the position is the row.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          <li key={i} className="rounded-md border border-slate-200 p-3 dark:border-slate-700">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-sm font-medium">Backup {i + 1}</span>
              {!disabled && (
                <Button
                  size="sm"
                  aria-label={`Remove backup ${i + 1}`}
                  onClick={() => update(rows.filter((_, j) => j !== i))}
                >
                  Remove
                </Button>
              )}
            </div>
            <ModelSelect
              label="Runs on"
              value={ref}
              onChange={(next) => update(rows.map((r, j) => (j === i ? next : r)))}
              models={models}
              disabled={disabled}
              claudeCode={claudeCode}
              codexModels={codexModels}
              cursorModels={cursorModels}
              geminiModels={geminiModels}
            />
          </li>
        ))}
      </ol>
      {!disabled && rows.length < MAX_BACKUP_MODELS && (
        <Button className="mt-3" onClick={() => setRows([...rows, ""])}>
          {rows.length ? "Add another" : "Add a backup model"}
        </Button>
      )}
    </div>
  );
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((r, i) => r === b[i]);

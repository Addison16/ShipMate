import type { CrewDto, UserDto } from "@shipmate/core";
import { useEffect, useState } from "react";
import { useCrewName, useThemeText } from "../appearance.js";
import { Button, cx, ErrorText, focusRing } from "./ui.js";

/** Shared crew a member could be limited to; the Captain is always theirs, so it is not listed. */
export const limitableCrew = (crew: CrewDto[]) =>
  crew.filter((c) => !c.captain && c.visibility === "shared" && c.status === "active");

/** What a member's crew limit reads as in the Users table. */
export function crewLimitLabel(user: UserDto, crew: CrewDto[] | null, all: string): string {
  if (!user.allowedCrew) return all;
  const known = crew ? limitableCrew(crew).filter((c) => user.allowedCrew?.includes(c.slug)) : [];
  if (known.length === 1 && known[0]) return known[0].name;
  return `${known.length} picked`;
}

/** The owner picks which crew a member may use: everyone shared, or only the ticked ones. */
export function CrewAccessDialog({
  user,
  crew,
  onClose,
  onSave,
}: {
  user: UserDto;
  crew: CrewDto[];
  onClose: () => void;
  onSave: (allowedCrew: string[] | null) => Promise<boolean>;
}) {
  const t = useThemeText();
  const crewName = useCrewName();
  const list = limitableCrew(crew);
  const captain = crew.find((c) => c.captain);
  const [limited, setLimited] = useState(user.allowedCrew !== null);
  const [picked, setPicked] = useState<Set<string>>(new Set(user.allowedCrew ?? []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggle = (slug: string) =>
    setPicked((old) => {
      const next = new Set(old);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });

  async function save() {
    setBusy(true);
    setError(null);
    // Keep only crew that still exist, so a retired one does not linger in the list.
    const slugs = list.map((c) => c.slug).filter((s) => picked.has(s));
    const ok = await onSave(limited ? slugs : null);
    setBusy(false);
    if (ok) onClose();
    else setError("Could not save. Try again.");
  }

  const option = (value: boolean, label: string) => (
    <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 text-sm">
      <input
        type="radio"
        name={`crew-limit-${user.id}`}
        className={cx("size-5 accent-accent-700", focusRing)}
        checked={limited === value}
        onChange={() => setLimited(value)}
      />
      <span>{label}</span>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <button
        type="button"
        aria-label="Close"
        className="slide-over-backdrop absolute inset-0 bg-slate-950/40"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`What ${user.displayName} can use`}
        className="relative max-h-[85dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-5 pb-[calc(1.25rem+var(--safe-bottom))] text-left whitespace-normal shadow-2xl sm:rounded-2xl sm:pb-5 dark:border-slate-700 dark:bg-slate-900"
      >
        <h2 className="text-base font-semibold">What {user.displayName} can use</h2>
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
          {option(false, t("All crew members"))}
          {option(true, "Only these")}
        </div>
        {limited && (
          <>
            {list.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t("There are no shared crew members to pick yet.")}
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
                {list.map((c) => (
                  <li key={c.slug}>
                    <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                      <input
                        type="checkbox"
                        className={cx("size-5 accent-accent-700", focusRing)}
                        checked={picked.has(c.slug)}
                        onChange={() => toggle(c.slug)}
                      />
                      <span className="min-w-0">
                        <span className="block break-words">{c.name}</span>
                        <span className="block text-xs break-all text-slate-500 dark:text-slate-400">
                          {c.model}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {captain ? crewName(captain.name) : t("The Captain")} stays available and hands work
              only to these.
            </p>
          </>
        )}
        <ErrorText>{error}</ErrorText>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save"}
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
        <details className="text-sm text-slate-500 dark:text-slate-400">
          <summary className="cursor-pointer">More details</summary>
          <p className="mt-2">
            {t(
              "Members can't change models or settings, so each crew member's model is the model they get. The limit also covers group chats, scheduled jobs and other apps. Owners and admins always see every crew member.",
            )}
          </p>
        </details>
      </div>
    </div>
  );
}

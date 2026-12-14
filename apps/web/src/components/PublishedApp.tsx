import type { HostedAppDto } from "@shipmate/core";
import { useEffect, useState } from "react";
import { errorMessage } from "../api.js";
import { useUser } from "../auth.js";
import { appFrameDocument } from "../lib/app-frame.js";
import { appSource, type ChatApp } from "../lib/chat-apps.js";
import { copyText } from "../lib/clipboard.js";
import { hostedAppsApi, hostedAppUrl } from "../lib/hosted-apps.js";
import { useSidePanel } from "./SidePanelContext.js";
import { cx, focusRing } from "./ui.js";

/** An app's code; for one published as files, loaded when first asked for. */
export function useAppCode(
  app: ChatApp,
  wanted = true,
): { text: string | null; error: string | null } {
  const [state, setState] = useState<{ text: string | null; error: string | null }>(() => ({
    text: app.source ? null : app.text,
    error: null,
  }));
  useEffect(() => {
    if (!app.source) {
      setState({ text: app.text, error: null });
      return;
    }
    if (!wanted) return;
    let live = true;
    setState({ text: null, error: null });
    appSource(app).then(
      (text) => live && setState({ text, error: null }),
      (err) => live && setState({ text: null, error: errorMessage(err) }),
    );
    return () => {
      live = false;
    };
  }, [app, wanted]);
  return state;
}

/** "114 KB" */
export const sizeLabel = (chars: number) =>
  chars >= 1_000_000
    ? `${(chars / 1_000_000).toFixed(1)} MB`
    : `${Math.max(1, Math.round(chars / 1000))} KB`;

/** Addresses being made right now, by app. */
const making = new Map<string, Promise<HostedAppDto>>();

/** Apps whose own address this browser already tried to make, so stopping sharing sticks. */
const triedKey = (id: string) => `shipmate.app-link.${id}`;
function tried(id: string): boolean {
  try {
    return localStorage.getItem(triedKey(id)) !== null;
  } catch {
    return false;
  }
}
function markTried(id: string) {
  try {
    localStorage.setItem(triedKey(id), "1");
  } catch {}
}

/**
 * The own address an agent asked for when it published an app (`link`). The browser of the
 * person it worked for makes it the first time the reply shows (the page is built here, as for
 * Share), then shows it with Copy and Open.
 */
export function AppLinkRow({ app, messageId }: { app: ChatApp; messageId: string }) {
  const panel = useSidePanel();
  const user = useUser();
  const ref = app.source;
  const scope = panel?.scope;
  const latest = panel?.apps.filter((v) => v.key === app.key).at(-1);
  const isLatest = latest?.messageId === messageId && latest.text === app.text;
  const [hosted, setHosted] = useState<HostedAppDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!ref?.link || !scope || ref.linkFor !== user.id) return;
    let live = true;
    (async () => {
      const pending = making.get(ref.id);
      if (pending) {
        setBusy(true);
        const made = await pending;
        if (live) setHosted(made);
        return;
      }
      const found =
        (await hostedAppsApi.list(scope)).apps.find((a) => a.mine && a.appKey === app.key) ?? null;
      if (!live) return;
      if (found?.messageId === messageId || !isLatest || tried(ref.id) || making.has(ref.id)) {
        setHosted(found);
        return;
      }
      markTried(ref.id);
      setBusy(true);
      // Kept going if this card goes away meanwhile; a card shown again waits for it.
      const job = (async () => {
        const html = await appFrameDocument(app, {}, { hosted: true });
        return (
          await hostedAppsApi.host({
            conversationId: scope,
            appKey: app.key,
            messageId,
            title: app.title,
            icon: app.source?.icon,
            html,
            access: ref.link,
          })
        ).app;
      })();
      making.set(ref.id, job);
      job.catch(() => making.delete(ref.id));
      const made = await job;
      if (live) setHosted(made);
    })().then(
      () => live && setBusy(false),
      (err) => {
        if (!live) return;
        setBusy(false);
        setError(errorMessage(err));
      },
    );
    return () => {
      live = false;
    };
  }, [ref, scope, user.id, app, messageId, isLatest]);
  if (!ref?.link || ref.linkFor !== user.id) return null;
  if (!hosted) {
    if (!busy && !error) return null;
    return (
      <p className="border-t border-slate-200 px-3 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
        {error ? `Could not make its link: ${error}` : "Making its link…"}
      </p>
    );
  }
  const url = hostedAppUrl(hosted.slug);
  const button = cx(
    "min-h-8 shrink-0 rounded-md px-2.5 text-xs font-medium text-accent-800 hover:bg-accent-700/10 dark:text-accent-200 dark:hover:bg-accent-400/15",
    focusRing,
  );
  return (
    <div className="flex items-center gap-1 border-t border-slate-200 py-1 pr-1 pl-3 dark:border-slate-700">
      <span
        className="min-w-0 flex-1 truncate text-xs text-slate-600 dark:text-slate-300"
        title={url}
      >
        Its own page
      </span>
      <button
        type="button"
        className={button}
        onClick={() =>
          void copyText(url).then(
            () => setCopied(true),
            () => setError("Could not copy the link."),
          )
        }
      >
        {copied ? "Copied" : "Copy link"}
      </button>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className={cx(button, "inline-flex items-center")}
      >
        Open
      </a>
    </div>
  );
}

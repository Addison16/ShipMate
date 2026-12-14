import type { HostedAppAccess, HostedAppDto } from "@shipmate/core";
import { useEffect, useState } from "react";
import { errorMessage } from "../api.js";
import { appFrameDocument } from "../lib/app-frame.js";
import type { AppVersion } from "../lib/chat-apps.js";
import { copyText } from "../lib/clipboard.js";
import { ACCESS_LABEL, hostedAppsApi, hostedAppUrl } from "../lib/hosted-apps.js";
import { AppIconEditor } from "./IconEditor.js";
import { Button, cx, ErrorText, focusRing, Loading } from "./ui.js";

/**
 * Give one of a chat's apps its own address on this Shipmate, move the address to the version
 * being looked at, choose who can open it, or stop sharing it.
 */
export function ShareAppDialog({
  app,
  versions,
  conversationId,
  onClose,
}: {
  /** The version on screen. */
  app: AppVersion;
  /** Every version of this app in the chat, oldest first, to name the one the link shows. */
  versions: AppVersion[];
  conversationId: string;
  onClose: () => void;
}) {
  const [hosted, setHosted] = useState<HostedAppDto | null | undefined>(undefined);
  const [access, setAccess] = useState<HostedAppAccess>("link");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    hostedAppsApi.list(conversationId).then(
      (r) => {
        if (!live) return;
        const found = r.apps.find((a) => a.mine && a.appKey === app.key) ?? null;
        setHosted(found);
        if (found) setAccess(found.access);
      },
      (err) => live && setError(errorMessage(err)),
    );
    return () => {
      live = false;
    };
  }, [conversationId, app.key]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function run(action: () => Promise<HostedAppDto | null>) {
    setBusy(true);
    setError(null);
    try {
      setHosted(await action());
      setCopied(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  // The page is built here, as the chat runs it, but with no saved data of yours inside.
  const publish = (to: HostedAppAccess) =>
    run(async () => {
      const html = await appFrameDocument(app, {}, { hosted: true });
      return (
        await hostedAppsApi.host({
          conversationId,
          appKey: app.key,
          messageId: app.messageId,
          title: app.title,
          icon: app.source?.icon,
          html,
          access: to,
        })
      ).app;
    });
  const changeAccess = (to: HostedAppAccess) => {
    setAccess(to);
    if (hosted) void run(async () => (await hostedAppsApi.update(hosted.id, { access: to })).app);
  };
  const stop = () =>
    run(async () => {
      if (hosted) await hostedAppsApi.remove(hosted.id);
      return null;
    });

  const url = hosted ? hostedAppUrl(hosted.slug) : "";
  const linked = hosted ? versions.findIndex((v) => v.messageId === hosted.messageId) : -1;
  const onScreen = versions.findIndex((v) => v.messageId === app.messageId && v.text === app.text);
  const behind = hosted !== null && hosted !== undefined && hosted.messageId !== app.messageId;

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
        aria-label={`Share ${app.title}`}
        className="relative max-h-[94dvh] overflow-y-auto w-full max-w-md space-y-4 rounded-t-2xl border border-slate-200 bg-white p-5 pb-[calc(1.25rem+var(--safe-bottom))] text-left whitespace-normal shadow-2xl sm:rounded-2xl sm:pb-5 dark:border-slate-700 dark:bg-slate-900"
      >
        <h2 className="text-base font-semibold">Share {app.title}</h2>
        <ErrorText>{error}</ErrorText>
        {hosted === undefined && !error && <Loading lines={2} />}

        {hosted !== undefined && (
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-sm font-medium">Who can open it</legend>
            {(["link", "members"] as const).map((a) => (
              <label
                key={a}
                className={cx(
                  "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 text-sm",
                  access === a
                    ? "border-accent-600 bg-accent-700/5 dark:border-accent-400 dark:bg-accent-400/10"
                    : "border-slate-200 dark:border-slate-700",
                )}
              >
                <input
                  type="radio"
                  name="app-access"
                  checked={access === a}
                  disabled={busy}
                  onChange={() => changeAccess(a)}
                  className={cx("size-4 accent-accent-600", focusRing)}
                />
                {ACCESS_LABEL[a]}
              </label>
            ))}
          </fieldset>
        )}

        {hosted === null && (
          <>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              The app gets its own address here, full screen, with no chat around it. It stays on
              this version until you update it.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy} onClick={() => void publish(access)}>
                {busy ? "Making…" : "Make a link"}
              </Button>
              <Button onClick={onClose}>Cancel</Button>
            </div>
          </>
        )}

        {hosted && (
          <>
            <AppIconEditor app={hosted} changed={setHosted} />
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Open this link in Safari before adding a bookmark. The Shipmate homepage has a
              separate icon.
            </p>
            <code className="block rounded-lg bg-slate-100 px-3 py-2 text-sm break-all select-all dark:bg-slate-800">
              {url}
            </code>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {linked === -1
                ? "The link shows an older version."
                : `The link shows version ${linked + 1}.`}
              {behind && onScreen !== -1 && ` You are looking at version ${onScreen + 1}.`}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                onClick={() =>
                  void copyText(url).then(
                    () => setCopied(true),
                    () => setError("Could not copy. Select the link and copy it by hand."),
                  )
                }
              >
                {copied ? "Copied" : "Copy link"}
              </Button>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className={cx(
                  "inline-flex items-center rounded-md border border-slate-300 px-3.5 py-2 text-sm font-medium hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800",
                  focusRing,
                )}
              >
                Open
              </a>
              {behind && (
                <Button disabled={busy} onClick={() => void publish(access)}>
                  {busy ? "Updating…" : "Update to this version"}
                </Button>
              )}
              <Button variant="danger" disabled={busy} onClick={() => void stop()}>
                Stop sharing
              </Button>
            </div>
            <details className="text-sm text-slate-500 dark:text-slate-400">
              <summary className="cursor-pointer">More details</summary>
              <p className="mt-2">
                The app runs locked away from Shipmate: it cannot see your sign-in, your chats or
                the internet. What it saves stays in each visitor's own browser. People outside your
                home network can only open it if your Shipmate is reachable from the internet.
                Settings → Shared apps lists every app you share.
              </p>
            </details>
          </>
        )}
      </div>
    </div>
  );
}

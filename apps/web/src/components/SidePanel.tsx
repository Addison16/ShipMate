import { type ReactNode, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { type AppVersion, appFileName, type ChatApp } from "../lib/chat-apps.js";
import { saveTextFile } from "../lib/chat-export.js";
import { runningId } from "../lib/running-apps.js";
import { type PanelItem, panelFileName, panelFrameDocument } from "../lib/side-panel.js";
import { CopyButton } from "./CopyButton.js";
import { CodeBlock, Markdown } from "./Markdown.js";
import { useAppCode } from "./PublishedApp.js";
import { AppSlot, useRunningApps } from "./RunningApps.js";
import { ShareAppDialog } from "./ShareAppDialog.js";
import { useSidePanel } from "./SidePanelContext.js";
import { cx, focusRing } from "./ui.js";

const tab = (on: boolean) =>
  cx(
    "rounded-md px-2.5 py-1.5 text-sm font-medium",
    focusRing,
    on
      ? "bg-accent-700/10 text-accent-800 dark:bg-accent-400/15 dark:text-accent-200"
      : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
  );

/** Most of an app's code shown in the Code tab. */
const CODE_SHOWN = 300_000;

/** Phones show the panel over the whole chat; the message box is under it. */
const narrow = () => !window.matchMedia("(min-width: 1024px)").matches;

/**
 * A page, picture, document, long piece of code or app from a reply, opened beside the chat: a
 * column on a wide screen, the whole screen on a phone. Renders nothing while nothing is open.
 */
export function SidePanel() {
  const panel = useSidePanel();
  const open = panel?.open ?? null;
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // A dialog on top (sharing) closes first.
      if (e.key === "Escape" && !document.querySelector('[role="dialog"]')) panel?.close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, panel]);
  useEffect(() => {
    if (!open) setFull(false);
  }, [open]);
  if (!panel || !open) return null;
  return (
    <section
      data-side-panel
      aria-label={`Opened beside the chat: ${open.kind === "app" ? open.app.title : open.item.title}`}
      className={cx(
        "fixed inset-0 pt-[env(safe-area-inset-top)] z-40 flex min-w-0 flex-col bg-white dark:bg-slate-900",
        !full &&
          "lg:static lg:pt-0 lg:z-auto lg:w-[46%] lg:max-w-3xl lg:shrink-0 lg:border-l lg:border-slate-200 lg:dark:border-slate-800",
      )}
    >
      {open.kind === "app" ? (
        <AppView app={open.app} full={full} setFull={setFull} />
      ) : (
        <ItemView item={open.item} />
      )}
    </section>
  );
}

function Header({ title, children }: { title: string; children?: ReactNode }) {
  const panel = useSidePanel();
  return (
    <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h2>
      {children}
      <button
        type="button"
        onClick={panel?.close}
        className={cx(
          "rounded-md px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800",
          focusRing,
        )}
      >
        Close
      </button>
    </div>
  );
}

const toolbar =
  "flex flex-wrap items-center gap-1 border-b border-slate-200 px-2 py-1.5 dark:border-slate-800";

function ItemView({ item }: { item: PanelItem }) {
  const [source, setSource] = useState(false);
  // A newly opened item starts on its preview.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when another item opens
  useEffect(() => setSource(false), [item]);
  const framed = item.kind === "page" || item.kind === "picture";
  const hasPreview = item.kind !== "code";
  return (
    <>
      <Header title={item.title} />
      <div className={toolbar}>
        {hasPreview && (
          <>
            <button
              type="button"
              aria-pressed={!source}
              className={tab(!source)}
              onClick={() => setSource(false)}
            >
              {item.kind === "document" ? "Document" : "Preview"}
            </button>
            <button
              type="button"
              aria-pressed={source}
              className={tab(source)}
              onClick={() => setSource(true)}
            >
              Code
            </button>
          </>
        )}
        <span className="flex-1" />
        <CopyButton
          text={item.text}
          label="Copy"
          className="text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        />
        <button
          type="button"
          className={tab(false)}
          onClick={() => saveTextFile(panelFileName(item), item.text)}
        >
          Save
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto" style={{ paddingBottom: "var(--safe-bottom)" }}>
        {framed && !source ? (
          // No same-origin and no network: the page runs on its own, apart from Shipmate.
          <iframe
            title={item.title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={panelFrameDocument(item)}
            className="h-full w-full border-0 bg-white"
          />
        ) : item.kind === "document" && !source ? (
          <div className="mx-auto max-w-prose px-4 py-4 text-[0.95rem] leading-relaxed">
            <Markdown text={item.text} />
          </div>
        ) : (
          <div className="p-2">
            <CodeBlock lang={item.lang} text={item.text} />
          </div>
        )}
      </div>
    </>
  );
}

/**
 * One of the chat's apps, running. Later versions of it (the agent sent it again under the same
 * title) can be picked; while the newest is showing, a newer one replaces it as it arrives.
 */
function AppView({
  app,
  full,
  setFull,
}: {
  app: ChatApp;
  full: boolean;
  setFull: (full: boolean) => void;
}) {
  const panel = useSidePanel();
  const all = panel?.apps ?? [];
  const versions = useMemo(() => all.filter((v) => v.key === app.key), [all, app.key]);
  // null: follow the newest version.
  // Kept by which message it came in, so loading older messages above does not change it.
  // Worked out as the app opens (not a moment later), so an app already running in an older
  // version is shown as it is rather than swapped for the newest and back.
  const [pick, setPick] = useState(() => ({ app, picked: pickedFor(app, versions) }));
  let picked = pick.picked;
  if (pick.app !== app) {
    picked = pickedFor(app, versions);
    setPick({ app, picked });
  }
  const setPicked = (next: Picked) => setPick({ app, picked: next });
  let at = picked
    ? versions.findIndex((v) => v.messageId === picked.messageId && v.text === picked.text)
    : -1;
  if (picked && at === -1) at = versions.findLastIndex((v) => v.text === picked.text);
  // The opened code is not among the chat's versions (yet: the chat is still loading, or the
  // message is further up than what is loaded). Show exactly what was opened, so an app that is
  // running in that version is brought back as it is rather than swapped for the newest.
  const pending = !!picked && at === -1;
  if (picked && at !== -1 && at === versions.length - 1) setPick({ app, picked: null });
  const index = at === -1 ? versions.length - 1 : at;
  const shown: ChatApp = pending ? app : (versions[index] ?? app);
  const [source, setSource] = useState(false);
  const [sharing, setSharing] = useState(false);
  const code = useAppCode(shown, source);
  const version = pending ? undefined : versions[index];
  const runner = useRunningApps();
  const scope = panel?.scope ?? "";
  const id = runningId(scope, shown.key);
  const askChange = () => {
    panel?.compose(`Change the "${shown.title}" app: `);
    if (narrow()) panel?.close();
  };
  return (
    <>
      <Header title={shown.title}>
        {versions.length > 1 && (
          <label className="shrink-0">
            <span className="sr-only">Version</span>
            <select
              value={index}
              onChange={(e) => {
                const i = Number(e.target.value);
                const v = versions[i];
                setPicked(
                  !v || i === versions.length - 1 ? null : { messageId: v.messageId, text: v.text },
                );
              }}
              className={cx(
                "rounded-md border border-control bg-white py-1 pr-7 pl-2 text-sm dark:bg-slate-900",
                focusRing,
              )}
            >
              {versions.map((v, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: one message can hold the same app twice
                <option key={`${v.messageId}-${i}`} value={i}>
                  {`Version ${i + 1}${i === versions.length - 1 ? " (latest)" : ""}`}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          className={tab(false)}
          onClick={() => {
            runner?.stop(id);
            panel?.close();
          }}
          title="Close the app and stop it running"
        >
          Stop
        </button>
      </Header>
      <div className={toolbar}>
        <button
          type="button"
          aria-pressed={!source}
          className={tab(!source)}
          onClick={() => setSource(false)}
        >
          App
        </button>
        <button
          type="button"
          aria-pressed={source}
          className={tab(source)}
          onClick={() => setSource(true)}
        >
          Code
        </button>
        <span className="flex-1" />
        {source ? (
          code.text !== null && (
            <>
              <CopyButton
                text={code.text}
                label="Copy"
                className="text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              />
              <button
                type="button"
                className={tab(false)}
                onClick={() => code.text !== null && saveTextFile(appFileName(shown), code.text)}
              >
                Save
              </button>
            </>
          )
        ) : (
          <>
            <button
              type="button"
              className={tab(false)}
              onClick={() => runner?.restart(id)}
              title="Start the app again"
            >
              Restart
            </button>
            <button
              type="button"
              className={cx(tab(false), "max-lg:hidden")}
              aria-pressed={full}
              onClick={() => setFull(!full)}
            >
              {full ? "Side view" : "Full screen"}
            </button>
          </>
        )}
        {panel && (
          <button
            type="button"
            className={cx(tab(false), "text-accent-700 dark:text-accent-300")}
            onClick={askChange}
          >
            Change…
          </button>
        )}
        {panel?.scope && version && (
          <button type="button" className={tab(false)} onClick={() => setSharing(true)}>
            Share
          </button>
        )}
      </div>
      {sharing &&
        version &&
        panel?.scope &&
        // On the page itself, not inside the panel: the running app's frame floats over the
        // panel and would cover a dialog kept in it.
        createPortal(
          <div className="text-slate-900 dark:text-slate-100">
            <ShareAppDialog
              app={version}
              versions={versions}
              conversationId={panel.scope}
              onClose={() => setSharing(false)}
            />
          </div>,
          document.body,
        )}
      <div className="min-h-0 flex-1 overflow-auto" style={{ paddingBottom: "var(--safe-bottom)" }}>
        {source ? (
          <div className="p-2">
            {code.text !== null ? (
              <CodeBlock
                lang={shown.lang}
                copyText={code.text}
                text={
                  // A big app's whole page would freeze the screen; Copy and Save take all of it.
                  code.text.length > CODE_SHOWN
                    ? `${code.text.slice(0, CODE_SHOWN)}\n\n… (${(code.text.length / 1_000_000).toFixed(1)} MB in all: Save gets the whole app)`
                    : code.text
                }
              />
            ) : (
              <p className="p-2 text-sm text-slate-500 dark:text-slate-400">
                {code.error ?? "Loading…"}
              </p>
            )}
          </div>
        ) : (
          <AppSlot
            scope={scope}
            app={shown}
            onFix={(error) => {
              panel?.compose(
                `The "${shown.title}" app shows this error:\n${error.slice(0, 1000)}\nPlease fix it.`,
              );
              if (narrow()) panel?.close();
            }}
          />
        )}
      </div>
    </>
  );
}

type Picked = { messageId: string; text: string } | null;

/** The version a newly opened app shows: null (follow the newest) unless it is an older one. */
function pickedFor(app: ChatApp, versions: AppVersion[]): Picked {
  const at = versions.findLastIndex((v) => v.text === app.text);
  const v = versions[at];
  if (!v) return { messageId: "", text: app.text };
  return at === versions.length - 1 ? null : { messageId: v.messageId, text: v.text };
}

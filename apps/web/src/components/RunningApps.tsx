import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useUser } from "../auth.js";
import {
  type AppFrameCommand,
  type AppFrameMessage,
  appFrameDocument,
  readAppStorage,
  writeAppStorage,
} from "../lib/app-frame.js";
import type { ChatApp } from "../lib/chat-apps.js";
import { MAX_RUNNING_APPS, type RunningApp, runningId, withApp } from "../lib/running-apps.js";
import { navigate } from "../router.js";
import { cx, focusRing } from "./ui.js";

/** What the open panel wants from the app it shows. */
interface SlotHandlers {
  /** The app's "Fix it" button was pressed with this error. */
  onFix: (error: string) => void;
}

interface Runner {
  /** Every app that is started, oldest first. */
  running: RunningApp[];
  /** Start an app, or swap it for another version. The same version is left running as it is. */
  show: (scope: string, app: ChatApp) => void;
  restart: (id: string) => void;
  stop: (id: string) => void;
  /** Stop every app of one chat (the chat was deleted or ended). */
  stopChat: (scope: string) => void;
  /** Where on the page an app shows; null puts it back in the background. */
  place: (id: string, el: HTMLElement | null, handlers?: SlotHandlers) => void;
  /** An app to open again once its chat is on screen. */
  wanted: { scope: string; key: string } | null;
  want: (wanted: { scope: string; key: string } | null) => void;
}

const RunnerContext = createContext<Runner | null>(null);

/** The apps running in this tab; null outside the signed-in app. */
export const useRunningApps = () => useContext(RunnerContext);

/**
 * Keeps apps from chats alive while the person moves around Shipmate. An app's frame is made
 * once and never moved in the page (moving a frame restarts it): it floats over the open panel's
 * slot while showing, and sits unseen behind the page otherwise. Closing the tab ends them all.
 */
export function RunningAppsProvider({ children }: { children: ReactNode }) {
  const [running, setRunning] = useState<RunningApp[]>([]);
  const [slots, setSlots] = useState<Record<string, HTMLElement>>({});
  const [wanted, want] = useState<{ scope: string; key: string } | null>(null);
  const handlers = useRef(new Map<string, SlotHandlers>());

  const show = useCallback((scope: string, app: ChatApp) => {
    setRunning((list) => withApp(list, scope, app, MAX_RUNNING_APPS));
  }, []);
  const restart = useCallback((id: string) => {
    setRunning((list) => list.map((r) => (r.id === id ? { ...r, run: r.run + 1 } : r)));
  }, []);
  const stop = useCallback((id: string) => {
    setRunning((list) => list.filter((r) => r.id !== id));
  }, []);
  const stopChat = useCallback((scope: string) => {
    setRunning((list) => list.filter((r) => r.scope !== scope));
  }, []);
  const place = useCallback((id: string, el: HTMLElement | null, h?: SlotHandlers) => {
    if (el && h) handlers.current.set(id, h);
    else handlers.current.delete(id);
    setSlots((was) => {
      if (el) return was[id] === el ? was : { ...was, [id]: el };
      if (!(id in was)) return was;
      const { [id]: _gone, ...rest } = was;
      return rest;
    });
  }, []);

  const runner = useMemo<Runner>(
    () => ({ running, show, restart, stop, stopChat, place, wanted, want }),
    [running, show, restart, stop, stopChat, place, wanted],
  );
  const user = useUser();
  const keepGoing = user.preferences.appsInBackground;
  return (
    <RunnerContext.Provider value={runner}>
      {children}
      {running.map((r) => (
        <RunningFrame
          // A restart or another version is a new frame.
          key={`${r.id}\n${r.run}`}
          app={r}
          slot={slots[r.id] ?? null}
          keepGoing={keepGoing}
          onFix={(error) => handlers.current.get(r.id)?.onFix(error)}
        />
      ))}
    </RunnerContext.Provider>
  );
}

/** One app's frame: over its slot while showing, unseen (running or paused) otherwise. */
function RunningFrame({
  app: running,
  slot,
  keepGoing,
  onFix,
}: {
  app: RunningApp;
  slot: HTMLElement | null;
  keepGoing: boolean;
  onFix: (error: string) => void;
}) {
  const { app, scope } = running;
  const wrap = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [doc, setDoc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const fix = useRef(onFix);
  fix.current = onFix;

  useEffect(() => {
    let live = true;
    appFrameDocument(app, readAppStorage(scope, app.key)).then(
      (d) => live && setDoc(d),
      (err: unknown) => live && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
  }, [app, scope]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      // Only this app's own frame is listened to; it can save its data or ask for a fix.
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const msg = e.data as Partial<AppFrameMessage> | null;
      if (msg?.type === "shipmate-app:storage") writeAppStorage(scope, app.key, msg.data);
      else if (msg?.type === "shipmate-app:fix" && typeof msg.error === "string") {
        fix.current(msg.error);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [app, scope]);

  // Follow the slot: the frame is not inside it, so it is laid over it every frame it is shown.
  useEffect(() => {
    const el = wrap.current;
    if (!el || !slot) return;
    let last = "";
    let tick = 0;
    const follow = () => {
      const r = slot.getBoundingClientRect();
      const next = `${r.left},${r.top},${r.width},${r.height}`;
      if (next !== last) {
        last = next;
        el.style.left = `${r.left}px`;
        el.style.top = `${r.top}px`;
        el.style.width = `${r.width}px`;
        el.style.height = `${r.height}px`;
      }
      tick = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(tick);
  }, [slot]);

  // Out of sight with "keep running" off: hold the app still until it shows again.
  const paused = !slot && !keepGoing;
  useEffect(() => {
    if (!loaded) return;
    const command: AppFrameCommand = {
      type: paused ? "shipmate-app:pause" : "shipmate-app:resume",
    };
    frame.current?.contentWindow?.postMessage(command, "*");
  }, [paused, loaded]);

  const shown = !!slot;
  return (
    <div
      ref={wrap}
      data-running-app={running.id}
      data-app-state={shown ? "shown" : paused ? "paused" : "background"}
      aria-hidden={shown ? undefined : true}
      inert={!shown}
      // Unseen, it stays on the page at its last size: browsers slow down frames that are taken
      // off the page or scrolled out of view, and the app should find its size unchanged.
      className={
        shown ? "fixed z-40 bg-white" : "pointer-events-none fixed -z-10 bg-white opacity-0"
      }
      style={shown ? undefined : { visibility: paused ? "hidden" : undefined }}
    >
      {error ? (
        <p className="p-4 text-sm text-red-700">Could not start: {error}</p>
      ) : doc === null ? (
        <p className="p-4 text-sm text-slate-500">Starting…</p>
      ) : (
        // No same-origin and no network: the app runs on its own, apart from Shipmate.
        <iframe
          ref={frame}
          title={app.title}
          tabIndex={shown ? undefined : -1}
          sandbox="allow-scripts allow-forms allow-modals"
          referrerPolicy="no-referrer"
          srcDoc={doc}
          onLoad={() => setLoaded(true)}
          className="h-full w-full border-0 bg-white"
        />
      )}
    </div>
  );
}

/**
 * Where a running app shows inside the open panel. Starts the app if it is not running yet;
 * taking the slot away (panel closed, another chat) leaves the app going in the background.
 */
export function AppSlot({
  scope,
  app,
  onFix,
}: {
  scope: string;
  app: ChatApp;
  onFix: (error: string) => void;
}) {
  const runner = useRunningApps();
  const el = useRef<HTMLDivElement>(null);
  const show = runner?.show;
  const place = runner?.place;
  const id = runningId(scope, app.key);
  const fix = useRef(onFix);
  fix.current = onFix;
  useEffect(() => show?.(scope, app), [show, scope, app]);
  useEffect(() => {
    place?.(id, el.current, { onFix: (error) => fix.current(error) });
    return () => place?.(id, null);
  }, [place, id]);
  return <div ref={el} className="h-full w-full bg-white" />;
}

/**
 * The apps going in the background, above the chat list: open one again or stop it. Shows
 * nothing while none are running.
 */
export function RunningAppsList({ chatTitle }: { chatTitle: (chatId: string) => string | null }) {
  const runner = useRunningApps();
  const user = useUser();
  if (!runner || runner.running.length === 0) return null;
  const keepGoing = user.preferences.appsInBackground;
  const action = cx(
    "min-h-8 shrink-0 rounded-md px-2.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800",
    focusRing,
  );
  return (
    <section
      aria-label={keepGoing ? "Running apps" : "Paused apps"}
      className="rounded-lg border border-slate-200 dark:border-slate-700"
    >
      <h2 className="flex items-center gap-1.5 px-2.5 pt-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
        <span
          aria-hidden="true"
          className={cx(
            "size-1.5 rounded-full",
            keepGoing ? "animate-breathe bg-emerald-500" : "bg-amber-400",
          )}
        />
        {keepGoing ? "Running apps" : "Paused apps"}
      </h2>
      <ul>
        {runner.running.map((r) => (
          <li key={r.id} className="flex items-center gap-1 py-1 pr-1 pl-2.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{r.app.title}</span>
              <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                {chatTitle(r.scope) ?? "Chat"}
              </span>
            </span>
            <button
              type="button"
              className={cx(action, "text-accent-700 dark:text-accent-300")}
              aria-label={`Open the ${r.app.title} app`}
              onClick={() => {
                runner.want({ scope: r.scope, key: r.app.key });
                navigate(`/bridge/${r.scope}`);
              }}
            >
              Open
            </button>
            <button
              type="button"
              className={cx(action, "text-slate-600 dark:text-slate-300")}
              aria-label={`Stop the ${r.app.title} app`}
              onClick={() => runner.stop(r.id)}
            >
              Stop
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

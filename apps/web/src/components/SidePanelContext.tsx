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
import type { AppVersion, ChatApp } from "../lib/chat-apps.js";
import type { PanelItem } from "../lib/side-panel.js";
import { useRunningApps } from "./RunningApps.js";

/** What is open beside the chat: a page, picture, document or code, or one of the chat's apps. */
export type PanelOpen = { kind: "item"; item: PanelItem } | { kind: "app"; app: ChatApp };

interface PanelControl {
  /** The chat this panel belongs to (its id); apps keep their data under it. */
  scope: string;
  open: PanelOpen | null;
  /** A page, picture, document or code from a reply. */
  item: PanelItem | null;
  openItem: (item: PanelItem) => void;
  openApp: (app: ChatApp) => void;
  close: () => void;
  /** Every app version in the chat, oldest first, as the chat reports them. */
  apps: AppVersion[];
  setApps: (apps: AppVersion[]) => void;
  /** Puts text in the chat's message box for the person to finish and send. */
  compose: (text: string) => void;
  setComposer: (fn: ((text: string) => void) | null) => void;
}

const PanelContext = createContext<PanelControl | null>(null);

/** The side panel of the chat this is rendered in; null where there is none (settings pages). */
export const useSidePanel = () => useContext(PanelContext);

/**
 * Holds what is open beside the chat. `scope` is the chat's id: switching chats closes the
 * panel, so one chat's page is never left showing next to another.
 */
export function SidePanelProvider({ scope, children }: { scope: string; children: ReactNode }) {
  const [state, setState] = useState<{ scope: string; open: PanelOpen } | null>(null);
  const [apps, setAppsState] = useState<{ scope: string; apps: AppVersion[] }>({
    scope,
    apps: [],
  });
  const composer = useRef<((text: string) => void) | null>(null);
  // Another chat: forget what was open, so coming back does not reopen it.
  if (state && state.scope !== scope) setState(null);
  const open = state && state.scope === scope ? state.open : null;
  const chatApps = apps.scope === scope ? apps.apps : [];
  const setApps = useCallback(
    (next: AppVersion[]) =>
      setAppsState((was) =>
        was.scope === scope && sameVersions(was.apps, next) ? was : { scope, apps: next },
      ),
    [scope],
  );
  const setComposer = useCallback((fn: ((text: string) => void) | null) => {
    composer.current = fn;
  }, []);
  // "Open" on a running app elsewhere in Shipmate: show it once its chat is on screen.
  const runner = useRunningApps();
  const wanted = runner?.wanted;
  const want = runner?.want;
  const running = runner?.running;
  useEffect(() => {
    if (!wanted || wanted.scope !== scope) return;
    const app = running?.find((r) => r.scope === scope && r.app.key === wanted.key)?.app;
    if (app) setState({ scope, open: { kind: "app", app } });
    want?.(null);
  }, [wanted, want, running, scope]);
  const control = useMemo<PanelControl>(
    () => ({
      scope,
      open,
      item: open?.kind === "item" ? open.item : null,
      openItem: (item) => setState({ scope, open: { kind: "item", item } }),
      openApp: (app) => setState({ scope, open: { kind: "app", app } }),
      close: () => setState(null),
      apps: chatApps,
      setApps,
      compose: (text) => composer.current?.(text),
      setComposer,
    }),
    [open, scope, chatApps, setApps, setComposer],
  );
  return <PanelContext.Provider value={control}>{children}</PanelContext.Provider>;
}

function sameVersions(a: AppVersion[], b: AppVersion[]): boolean {
  return (
    a.length === b.length &&
    a.every((v, i) => v.messageId === b[i]?.messageId && v.text === b[i]?.text)
  );
}

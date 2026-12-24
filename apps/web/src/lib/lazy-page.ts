import { type ComponentType, lazy } from "react";

const RELOADED = "shipmate:page-reload";
/** After an update, one reload fetches the new file names; again within this long means it did not help. */
const RETRY_MS = 60_000;

/** True once a minute at most, so a page that keeps failing shows its error instead of looping. */
export function mayReload(storage: Pick<Storage, "getItem" | "setItem">, now = Date.now()) {
  try {
    const last = Number(storage.getItem(RELOADED));
    if (last && now - last < RETRY_MS) return false;
    storage.setItem(RELOADED, String(now));
    return true;
  } catch {
    return false;
  }
}

/**
 * A page in its own file, downloaded the first time it is opened. When the file is gone because
 * Shipmate was updated while this tab stayed open, the tab reloads once to get the new version.
 */
export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>) {
  const Page = lazy(async () => {
    try {
      return { default: await load() };
    } catch (err) {
      if (navigator.onLine && mayReload(window.sessionStorage)) {
        window.location.reload();
        // Keep the placeholder up until the reload takes over.
        return await new Promise<never>(() => {});
      }
      throw err;
    }
  });
  return Object.assign(Page, { preload: () => void load().catch(() => {}) });
}

/** Download pages while the browser has nothing better to do, so opening them later is instant. */
export function preloadWhenIdle(pages: { preload: () => void }[]): () => void {
  let stopped = false;
  const idle: (cb: () => void) => void =
    typeof window.requestIdleCallback === "function"
      ? (cb) => window.requestIdleCallback(cb, { timeout: 10_000 })
      : (cb) => window.setTimeout(cb, 1500);
  const next = (i: number) => {
    const page = pages[i];
    if (stopped || !page) return;
    page.preload();
    idle(() => next(i + 1));
  };
  const timer = window.setTimeout(() => idle(() => next(0)), 2000);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}

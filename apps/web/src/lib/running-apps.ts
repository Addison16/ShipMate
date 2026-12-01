/**
 * Apps from chats that are started in this tab. They keep going while the person moves around
 * Shipmate; closing the tab (or the phone putting it to sleep) ends them, and they start again
 * from what they saved.
 */
import type { ChatApp } from "./chat-apps.js";

export interface RunningApp {
  /** One per chat and app: a newer version takes the older one's place. */
  id: string;
  /** The chat the app belongs to. */
  scope: string;
  app: ChatApp;
  /** Goes up on every restart and every new version. */
  run: number;
}

/** Most apps going at once; starting one more stops the one started longest ago. */
export const MAX_RUNNING_APPS = 4;

export const runningId = (scope: string, appKey: string) => `${scope}\n${appKey}`;

/**
 * The list with this app running. The same version (the same code) is left alone, so opening an app that is
 * already going shows it as it is; another version replaces it. Over the limit, the app started
 * longest ago stops.
 */
export function withApp(
  list: RunningApp[],
  scope: string,
  app: ChatApp,
  max: number,
): RunningApp[] {
  const id = runningId(scope, app.key);
  const was = list.find((r) => r.id === id);
  if (was && was.app.text === app.text) return list;
  const next = [...list.filter((r) => r.id !== id), { id, scope, app, run: (was?.run ?? -1) + 1 }];
  return next.slice(Math.max(0, next.length - max));
}

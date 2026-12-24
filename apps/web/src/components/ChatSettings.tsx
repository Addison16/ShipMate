import type { ConversationDto, ToolCallDisplay } from "@shipmate/core";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../api.js";
import { useUpdateAppearance } from "../appearance.js";
import { useUser } from "../auth.js";
import { shareApi } from "../lib/share.js";
import { useResource } from "../lib/useResource.js";
import { href } from "../router.js";
import { useRunningApps } from "./RunningApps.js";
import { Button, Card, ErrorText, Loading, Muted, SelectField } from "./ui.js";

const CHOICES = [
  {
    value: true,
    label: "Keep it running",
    hint: "Timers, music and games carry on while you do something else.",
  },
  {
    value: false,
    label: "Pause it",
    hint: "It stops where it is and picks up from there when you open it again.",
  },
];

export function ToolCallSettings() {
  const user = useUser();
  const { update, error } = useUpdateAppearance();
  return (
    <Card>
      <SelectField
        label="Tool calls in chat"
        value={user.preferences.toolCallDisplay}
        onChange={(e) => void update({ toolCallDisplay: e.target.value as ToolCallDisplay })}
        hint="Tap a summary to show or hide the calls for one reply. Approval requests always stay visible."
      >
        <option value="collapsed">Show summary only</option>
        <option value="expanded">Expand by default</option>
        <option value="hidden">Hide tool calls and summaries</option>
      </SelectField>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

/** Settings → Chat and apps: what an app from a chat does once its panel is closed. */
export function ChatAppSettings() {
  const user = useUser();
  const { update, error } = useUpdateAppearance();
  const runner = useRunningApps();
  const going = runner?.running ?? [];
  return (
    <Card>
      <h2 className="mb-1 font-semibold">Apps in chats</h2>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        Apps and games your agents build for you. These choices are yours alone.
      </p>
      <div className="space-y-4">
        <fieldset className="space-y-2 text-sm">
          <legend className="mb-1 font-medium">When you close an app or go elsewhere</legend>
          {CHOICES.map((c) => (
            <label key={String(c.value)} className="flex items-start gap-2">
              <input
                type="radio"
                name="apps-in-background"
                className="mt-0.5 size-4 accent-accent-600"
                checked={user.preferences.appsInBackground === c.value}
                onChange={() => void update({ appsInBackground: c.value })}
              />
              <span>
                {c.label}
                <span className="block text-slate-500 dark:text-slate-400">{c.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-accent-600"
            checked={user.preferences.appsOpenThemselves}
            onChange={(e) => void update({ appsOpenThemselves: e.target.checked })}
          />
          <span>
            Open new apps by themselves
            <span className="block text-slate-500 dark:text-slate-400">
              On a computer, beside the chat. On a phone you always tap Open.
            </span>
          </span>
        </label>
        <ErrorText>{error}</ErrorText>
        {going.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-slate-600 dark:text-slate-400">
              {going.length === 1 ? "1 app is open" : `${going.length} apps are open`} in the
              background.
            </span>
            <Button
              size="sm"
              onClick={() => {
                for (const r of going) runner?.stop(r.id);
              }}
            >
              Stop {going.length === 1 ? "it" : "them all"}
            </Button>
          </div>
        )}
        <details className="text-sm text-slate-600 dark:text-slate-400">
          <summary className="cursor-pointer">More details</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>
              Apps keep going while you close their panel, switch chats or visit another page of
              Shipmate. Open or stop them from the list above your chats.
            </li>
            <li>
              Closing the browser tab or the phone app ends them. Phones also put a tab to sleep
              soon after you leave it. The app then starts again from what it saved.
            </li>
            <li>Up to 4 apps stay open at once. Opening a fifth stops the oldest.</li>
            <li>
              Links for apps are under{" "}
              <a
                className="text-accent-700 underline dark:text-accent-300"
                href={href("/shared-apps")}
              >
                Shared apps
              </a>
              .
            </li>
          </ul>
        </details>
      </div>
    </Card>
  );
}

/** Sizes an owner can pick for apps agents build from files, in MB. */
const APP_SIZES = [10, 25, 50, 100, 200];

/** Settings → Chat and apps, for the owner: how big an app an agent may build from files. */
export function AppSizeSetting() {
  const user = useUser();
  const [mb, setMb] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    api.getSettings().then(
      (s) => setMb(s.appSizeMb),
      (err) => setError(errorMessage(err)),
    );
  }, []);
  if (user.role !== "owner") return null;
  async function pick(next: number) {
    const was = mb;
    setMb(next);
    setSaved(false);
    setError(null);
    try {
      setMb((await api.updateSettings({ appSizeMb: next })).appSizeMb);
      setSaved(true);
    } catch (err) {
      setMb(was);
      setError(errorMessage(err));
    }
  }
  return (
    <Card>
      <h2 className="mb-1 font-semibold">Big apps</h2>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        Agents can build big apps and games as files. This is the most one app may weigh, with its
        pictures and sounds inside. Applies to everyone here.
      </p>
      {mb === null && !error ? (
        <Loading lines={1} />
      ) : (
        <SelectField
          label="Largest app"
          value={String(mb ?? 50)}
          onChange={(e) => void pick(Number(e.target.value))}
          hint={saved ? "Saved." : "Bigger apps take longer to open, most of all on a phone."}
        >
          {[...new Set([...APP_SIZES, mb ?? 50])]
            .sort((a, b) => a - b)
            .map((n) => (
              <option key={n} value={n}>
                {n} MB{n === 50 ? " (default)" : ""}
              </option>
            ))}
        </SelectField>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

/** Every chat of this person's that has a read-only link, with a way to turn the link off. */
export function SharedChatLinks() {
  const res = useResource(() =>
    api.listConversations().then((r) => r.conversations.filter((c) => c.shared)),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function stop(c: ConversationDto) {
    if (!window.confirm("Stop sharing this chat? The link stops working.")) return;
    setBusy(c.id);
    setError(null);
    try {
      await shareApi.stop(c.id);
      res.setData((res.data ?? []).filter((x) => x.id !== c.id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <h2 className="mb-1 font-semibold">Chats you share</h2>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        Chats with a read-only link. Anyone with the link can read them. Make one from a chat's menu
        with Share link.
      </p>
      <ErrorText>{error ?? res.error}</ErrorText>
      {!res.data && !res.error && <Loading lines={2} />}
      {res.data?.length === 0 && <Muted>No chat has a link right now.</Muted>}
      {res.data && res.data.length > 0 && (
        <ul className="divide-y divide-slate-200 dark:divide-slate-700">
          {res.data.map((c) => (
            <li key={c.id} className="flex items-center gap-2 py-2">
              <a
                href={href(`/bridge/${c.id}`)}
                className="min-w-0 flex-1 truncate text-sm font-medium text-accent-700 underline-offset-2 hover:underline dark:text-accent-300"
              >
                {c.title?.trim() || "Untitled chat"}
              </a>
              <Button size="sm" disabled={busy === c.id} onClick={() => void stop(c)}>
                Stop sharing
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

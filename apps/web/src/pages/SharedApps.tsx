import type { HostedAppDto } from "@shipmate/core";
import { useState } from "react";
import { errorMessage } from "../api.js";
import { AppIconEditor } from "../components/IconEditor.js";
import { NavIcon } from "../components/icons.js";
import {
  Badge,
  Button,
  EmptyState,
  ErrorText,
  Loading,
  Page,
  PageHeader,
} from "../components/ui.js";
import { copyText } from "../lib/clipboard.js";
import { formatTime } from "../lib/format.js";
import { ACCESS_LABEL, hostedAppsApi, hostedAppUrl } from "../lib/hosted-apps.js";
import { useResource } from "../lib/useResource.js";
import { href } from "../router.js";

/** Settings → Shared apps: every app from a chat that has its own address here. */
export function SharedAppsPage() {
  const res = useResource(() => hostedAppsApi.list().then((r) => r.apps));
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const apps = res.data ?? [];

  async function stop(a: HostedAppDto) {
    if (!window.confirm(`Stop sharing "${a.title}"? The link stops working.`)) return;
    setError(null);
    try {
      await hostedAppsApi.remove(a.id);
    } catch (err) {
      setError(errorMessage(err));
    }
    res.reload();
  }

  return (
    <Page>
      <PageHeader
        title="Shared apps"
        description="Apps from your chats that have their own link. Open one in its chat and tap Share to add one."
      />
      <div className="space-y-6">
        <ErrorText>{error ?? res.error}</ErrorText>
        {!res.data && !res.error && <Loading />}
        {res.data && apps.length === 0 && (
          <EmptyState icon={<NavIcon name="share" size={22} />} title="No shared apps yet">
            Ask an agent for an app, open it, then tap Share.
          </EmptyState>
        )}
        {apps.length > 0 && (
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900">
            {apps.map((a) => {
              const url = hostedAppUrl(a.slug);
              return (
                <li key={a.id} className="space-y-2 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="break-words">{a.title}</span>
                    <Badge tone={a.access === "link" ? "accent" : "neutral"}>
                      {ACCESS_LABEL[a.access]}
                    </Badge>
                  </div>
                  <AppIconEditor app={a} changed={() => res.reload()} />
                  <p className="text-sm break-all text-slate-500 dark:text-slate-400">{url}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {a.mine ? "" : `${a.ownerName} · `}Updated {formatTime(a.updatedAt)}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        void copyText(url).then(
                          () => setCopied(a.id),
                          () => setError("Could not copy. Select the link and copy it by hand."),
                        )
                      }
                    >
                      {copied === a.id ? "Copied" : "Copy link"}
                    </Button>
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800"
                    >
                      Open
                    </a>
                    {a.conversationId && a.mine && (
                      <a
                        href={href(`/bridge/${a.conversationId}`)}
                        className="inline-flex items-center rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800"
                      >
                        Go to chat
                      </a>
                    )}
                    <Button size="sm" variant="danger" onClick={() => void stop(a)}>
                      Stop sharing
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Page>
  );
}

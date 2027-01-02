import type { WebVpnSettingsDto } from "@shipmate/core";
import { useState } from "react";
import { errorMessage, request } from "../api.js";
import { useUser } from "../auth.js";
import { useResource } from "../lib/useResource.js";
import { Button, Card, ErrorText } from "./ui.js";

const url = "/api/settings/web-vpn";
type Policy = {
  settings: WebVpnSettingsDto;
  agents: { slug: string; name: string; status: string }[];
};
const modes = [
  ["off", "Off"],
  ["all", "All agents"],
  ["selected", "Selected agents"],
] as const;

export function WebVpnSettings() {
  return useUser().role === "owner" ? <WebVpnCard /> : null;
}

function WebVpnCard() {
  const res = useResource(() => request<Policy>("GET", url));
  const [draft, setDraft] = useState<WebVpnSettingsDto | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);
  const current = draft ?? res.data?.settings;
  const agents = res.data?.agents ?? [];
  const selected = agents.filter((agent) => current?.agents.includes(agent.slug));

  function edit(next: WebVpnSettingsDto) {
    setDraft(next);
    setNote(null);
  }

  async function run(action: "test" | "save") {
    if (!current || !res.data) return;
    setBusy(action);
    setNote(null);
    try {
      if (action === "test") {
        setNote(await request<{ ok: boolean; message: string }>("POST", `${url}/test`, {}));
      } else {
        const { settings } = await request<Pick<Policy, "settings">>("PUT", url, {
          mode: current.mode,
          agents: current.mode === "selected" ? selected.map((a) => a.slug) : [],
        });
        res.setData({ ...res.data, settings });
        setDraft(null);
        setNote({ ok: true, message: "Saved. Changes apply from the next turn." });
      }
    } catch (error) {
      setNote({ ok: false, message: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <h2 className="mb-1 font-semibold">Web VPN</h2>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        Route the Shipmate browser, web search and page reader through a separate VPN. Model
        connections and other tools keep their usual routes.{" "}
        <a
          className="underline"
          href="https://github.com/Addison16/ShipMate/blob/main/docs/web-vpn.md"
          target="_blank"
          rel="noreferrer"
        >
          Set up the VPN worker
        </a>
      </p>
      <ErrorText>{res.error}</ErrorText>
      {current && (
        <div className="space-y-4 text-sm">
          <fieldset className="flex flex-wrap gap-x-5 gap-y-2" disabled={!!busy}>
            <legend className="mb-2 font-medium">Use VPN for</legend>
            {modes.map(([mode, label]) => (
              <label key={mode} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="web-vpn"
                  checked={current.mode === mode}
                  onChange={() => edit({ ...current, mode })}
                />
                {label}
              </label>
            ))}
          </fieldset>
          {current.mode === "selected" && (
            <fieldset disabled={!!busy}>
              <legend className="mb-2 font-medium">Choose agents ({selected.length})</legend>
              <div className="grid max-h-60 gap-2 overflow-auto rounded-lg border border-slate-200 p-3 sm:grid-cols-2 dark:border-slate-700">
                {agents.map(({ slug, name, status }) => (
                  <label key={slug} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={current.agents.includes(slug)}
                      onChange={(event) =>
                        edit({
                          ...current,
                          agents: event.target.checked
                            ? [...current.agents, slug]
                            : current.agents.filter((id) => id !== slug),
                        })
                      }
                    />
                    <span className="break-words">
                      {name}
                      {status === "retired" ? " (retired)" : ""}
                    </span>
                  </label>
                ))}
                {!agents.length && <p>Add an agent to select it here.</p>}
              </div>
            </fieldset>
          )}
          {current.mode !== "off" && (
            <p className="text-slate-600 dark:text-slate-300">
              {current.mode === "all" && "Includes future agents. "}
              Protected searches use the worker’s private SearXNG. If the VPN is down, protected web
              tools stop until it reconnects.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              disabled={!!busy || !draft || (current.mode === "selected" && !selected.length)}
              onClick={() => void run("save")}
            >
              {busy === "save" ? "Saving…" : "Save"}
            </Button>
            <Button disabled={!!busy} onClick={() => void run("test")}>
              {busy === "test" ? "Testing…" : "Test VPN"}
            </Button>
            {draft && (
              <Button
                disabled={!!busy}
                variant="ghost"
                onClick={() => {
                  setDraft(null);
                  setNote(null);
                }}
              >
                Cancel
              </Button>
            )}
          </div>
          {note && (
            <p
              role="status"
              className={
                note.ok
                  ? "text-emerald-700 dark:text-emerald-300"
                  : "text-red-700 dark:text-red-300"
              }
            >
              {note.message}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

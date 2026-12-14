import {
  DISCORD_EVENTS,
  DISCORD_ISSUES,
  type DiscordEvent,
  discordEvents,
  followsIssue,
  type MonitorPolicy,
  monitorDefaults,
  type ServerDetail,
} from "@shipmate/core";
import { useState } from "react";
import { errorMessage, request } from "../api.js";
import { NavIcon } from "./icons.js";
import { Badge, Button, Card, cx, ErrorText, focusRing, Muted, TextField } from "./ui.js";

type Op = "save" | "delete" | "test";
const levels = [
  ["warning", "Warning", "text-amber-800 dark:text-amber-300", "accent-amber-600"],
  ["critical", "Critical", "text-rose-800 dark:text-rose-300", "accent-rose-600"],
  ["cleared", "Cleared", "text-teal-800 dark:text-teal-300", "accent-teal-600"],
] as const;
const connection = [
  ["offline", "Connector offline"],
  ["online", "Back online"],
] as const;

function AlertChecklist({
  policy,
  selected,
  change,
}: {
  policy: MonitorPolicy;
  selected: ReadonlySet<DiscordEvent>;
  change: (events: ReadonlySet<DiscordEvent>) => void;
}) {
  function toggle(event: DiscordEvent) {
    const next = new Set(selected);
    if (next.has(event)) next.delete(event);
    else next.add(event);
    for (const { code } of DISCORD_ISSUES) {
      if (!followsIssue(next, code)) next.delete(`${code}.cleared`);
    }
    change(next);
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h4 className="font-medium text-sm">Send alerts for</h4>
          <Badge tone="neutral">
            {selected.size} of {DISCORD_EVENTS.length} selected
          </Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => change(new Set(DISCORD_EVENTS))}>
            Select all
          </Button>
          <Button size="sm" onClick={() => change(new Set())}>
            Clear all
          </Button>
          <Button size="sm" onClick={() => change(new Set(discordEvents()))}>
            Defaults
          </Button>
        </div>
      </div>
      <div className="grid gap-2 @md:grid-cols-2">
        {connection.map(([event, label]) => (
          <label
            key={event}
            className={cx(
              "flex min-h-11 items-center gap-2.5 rounded-lg border px-3 text-sm font-medium cursor-pointer",
              selected.has(event)
                ? "border-accent-600/40 bg-accent-600/5 dark:bg-accent-400/10"
                : "border-slate-200 dark:border-slate-700",
            )}
          >
            <input
              type="checkbox"
              checked={selected.has(event)}
              onChange={() => toggle(event)}
              className={cx("size-4 accent-accent-700", focusRing)}
            />
            {label}
          </label>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        Check <strong>Cleared</strong> for a follow-up when a selected issue ends. A dash means that
        level doesn't apply. Only events reported by the connector can trigger alerts.
      </p>
      <div className="rounded-xl border border-slate-200 dark:border-slate-700">
        <table className="w-full table-fixed text-sm" aria-label="Discord alerts by issue">
          <thead>
            <tr className="bg-slate-50 text-[11px] @md:text-xs dark:bg-slate-800">
              <th scope="col" className="rounded-tl-xl px-2 py-3 text-left @md:px-4">
                Issue
              </th>
              {levels.map(([level, title, color]) => (
                <th
                  scope="col"
                  key={level}
                  className={cx("w-[3.1rem] last:rounded-tr-xl @md:w-20 @2xl:w-28", color)}
                >
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DISCORD_ISSUES.map((issue) => {
              const { code, label } = issue;
              const hints: { warning?: string; critical?: string } = issue;
              const following = followsIssue(selected, code);
              return (
                <tr
                  key={code}
                  className="border-t border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/60"
                >
                  <th
                    scope="row"
                    className="px-2 py-2 text-left text-xs font-medium @md:px-4 @md:text-sm"
                  >
                    {label}
                    {(code === "disk" || code === "volume") && (
                      <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">
                        {policy.diskWarning}% / {policy.diskCritical}% full
                      </span>
                    )}
                  </th>
                  {levels.map(([level, title, , accent]) => {
                    const event: DiscordEvent = `${code}.${level}`;
                    const hint =
                      level === "cleared" ? "Notify when this issue clears" : hints[level];
                    if (!hint)
                      return (
                        <td key={level} className="text-center text-slate-400">
                          —
                        </td>
                      );
                    const disabled = level === "cleared" && !following;
                    return (
                      <td
                        key={level}
                        className={
                          selected.has(event) ? "bg-slate-100/60 dark:bg-slate-800/50" : ""
                        }
                      >
                        <label
                          className={cx(
                            "flex min-h-11 items-center justify-center",
                            disabled ? "cursor-not-allowed opacity-35" : "cursor-pointer",
                          )}
                          title={disabled ? "Select an alert first" : hint}
                        >
                          <input
                            type="checkbox"
                            aria-label={`${label} · ${title}`}
                            className={cx("size-[1.125rem] cursor-inherit", focusRing, accent)}
                            disabled={disabled}
                            checked={selected.has(event)}
                            onChange={() => toggle(event)}
                          />
                        </label>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ServerAlerts({
  host,
  reload,
}: {
  host: ServerDetail;
  reload: () => Promise<void>;
}) {
  const [url, setUrl] = useState("");
  const [draft, setDraft] = useState<ReadonlySet<DiscordEvent> | null>(null);
  const [op, setOp] = useState<Op | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const current = host.discord;
  const saved = discordEvents(current);
  const selected = draft ?? new Set(saved);
  const changes =
    !!url.trim() || selected.size !== saved.length || saved.some((event) => !selected.has(event));
  const canSave = changes && !!(current || (url.trim() && selected.size));
  function resetFeedback() {
    setError("");
    setMessage("");
  }
  async function send(action: Op) {
    if (
      op ||
      (action === "save" && !canSave) ||
      (action === "delete" &&
        !window.confirm("Remove the saved webhook and stop Discord alerts for this server?"))
    )
      return;
    setOp(action);
    resetFeedback();
    try {
      const path = `/api/servers/${encodeURIComponent(host.id)}/discord`;
      if (action === "test") {
        await request("POST", `${path}/test`, {}, 15000);
        setMessage("Test sent. Check the Discord channel.");
      } else {
        if (action === "save")
          await request(
            "PUT",
            path,
            {
              mode: "custom",
              events: DISCORD_EVENTS.filter((e) => selected.has(e)),
              ...(url.trim() ? { url: url.trim() } : {}),
            },
            20000,
          );
        else await request("DELETE", path, undefined, 20000);
        setUrl("");
        await reload();
        setDraft(null);
        setMessage(
          action === "delete"
            ? "Webhook removed."
            : selected.size
              ? "Alerts saved. Send a test to check delivery."
              : "Alerts paused. Your webhook is still saved.",
        );
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setOp(null);
    }
  }
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-xl bg-indigo-50 p-2.5 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200">
          <NavIcon name="bell" />
        </span>
        <h3 className="mr-auto font-semibold">Discord alerts</h3>
        <Badge tone={current && saved.length ? "ok" : "neutral"}>
          {!current ? "Off" : saved.length ? "Enabled" : "Paused"}
        </Badge>
      </div>
      <p className="text-sm leading-relaxed">
        Send <strong>{host.name}</strong> and a short event summary to a private Discord channel.
        Docker logs and workload names stay out of the alert.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send("save");
        }}
      >
        <fieldset disabled={!!op} className="min-w-0 space-y-4">
          <TextField
            label={current ? "Replace webhook URL" : "Discord webhook URL"}
            value={url}
            autoComplete="off"
            type="password"
            autoCapitalize="none"
            spellCheck={false}
            required={!current}
            onChange={(e) => {
              resetFeedback();
              setUrl(e.target.value);
            }}
            placeholder={
              current ? "Saved · leave blank to keep" : "https://discord.com/api/webhooks/…"
            }
            hint="Keep this URL private. Shipmate stores it encrypted."
          />
          <AlertChecklist
            policy={host.monitoring?.policy ?? monitorDefaults}
            selected={selected}
            change={(events) => {
              resetFeedback();
              setDraft(events);
            }}
          />
          {selected.size === 0 && (
            <Muted>
              {current
                ? "Saving with nothing selected pauses alerts and keeps the webhook."
                : "Choose at least one event to enable alerts."}
            </Muted>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={!canSave}>
              {op === "save"
                ? "Saving…"
                : current
                  ? selected.size
                    ? "Save alerts"
                    : "Pause alerts"
                  : "Enable alerts"}
            </Button>
            {current && (
              <>
                <Button disabled={changes} onClick={() => void send("test")}>
                  {op === "test" ? "Sending…" : "Send test"}
                </Button>
                <Button variant="danger" onClick={() => void send("delete")}>
                  Remove webhook
                </Button>
              </>
            )}
          </div>
        </fieldset>
      </form>
      {message && (
        <p role="status" className="text-sm font-medium text-teal-700 dark:text-teal-300">
          {message}
        </p>
      )}
      <ErrorText>{error}</ErrorText>
      <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
        <Muted>
          <strong>In Discord</strong> open Server Settings → Integrations → Webhooks. Create a
          webhook for your alert channel, then copy its URL. Save here before sending a test.
        </Muted>
      </div>
    </Card>
  );
}

import {
  type Monitoring,
  type MonitorPolicy,
  MonitorPolicySchema,
  type ServerDetail,
} from "@shipmate/core";
import { useState } from "react";
import { errorMessage, request } from "../api.js";
import { Button, Card, ErrorText, Muted, SelectField, TextField } from "./ui.js";

const fields = [
  ["diskWarning", "Disk warning (%)", 1, 99],
  ["diskCritical", "Disk critical (%)", 2, 100],
  ["cpu", "CPU usage (%)", 1, 100],
  ["memory", "RAM usage (%)", 0, 100],
  ["temperature", "Temperature (°C)", 1, 150],
  ["daysLeft", "Storage remaining (days)", 1, 365],
  ["latency", "Latency (ms)", 1, 60000],
  ["loss", "Packet loss (%)", 1, 100],
  ["backupHours", "Maximum backup age (hours)", 1, 87600],
  ["holdSeconds", "Sustained warning (seconds)", 0, 3600],
  ["remindMinutes", "Discord reminder (minutes)", 0, 10080],
  ["watts", "Fallback power (W)", 0, 1000000],
  ["rate", "Electricity ($/kWh)", 0, 100],
] as const;
function format(key: keyof MonitorPolicy, value: number | boolean) {
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (key === "quietUntil") return value ? new Date(value).toLocaleString() : "Off";
  return value;
}
type Props = {
  host: ServerDetail;
  m: Monitoring;
  reload: () => Promise<void>;
  history: () => void;
};
export function MonitoringSettings({ host, m, reload, history }: Props) {
  const [draft, setDraft] = useState<{ base: MonitorPolicy; policy: MonitorPolicy } | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const path = `/api/servers/${host.id}`;
  const value = draft?.policy ?? m.policy;
  const now = Date.now();
  const [duration, setDuration] = useState(60);
  const [warningsOnly, setWarningsOnly] = useState(true);
  function edit(next: Partial<MonitorPolicy>) {
    setDraft({ base: draft?.base ?? m.policy, policy: { ...value, ...next } });
    setError("");
    setNotice("");
  }
  async function save(next: MonitorPolicy) {
    const result = MonitorPolicySchema.safeParse(next);
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? "Check settings.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request("PUT", `${path}/monitoring`, {
        policy: result.data,
        base: draft?.base ?? m.policy,
      });
      setDraft(null);
      await reload();
      setNotice("Monitoring settings saved.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function summary() {
    setBusy(true);
    setError("");
    try {
      setPreview((await request<{ summary: string }>("GET", `${path}/weekly`)).summary);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const previous = m.previous;
  const changed = previous
    ? (Object.keys(m.policy) as (keyof MonitorPolicy)[]).filter(
        (k) => k !== "quietUntil" && k !== "quietWarningsOnly" && m.policy[k] !== previous[k],
      )
    : [];
  const active = m.policy.quietUntil > now;
  const connected =
    host.discord && (host.discord.mode !== "custom" || host.discord.events.length > 0);
  return (
    <Card className="space-y-4">
      <h3 className="font-semibold">Maintenance window</h3>
      <Muted>
        Pause automatic starts and weekly summaries. Choose which notifications to mute. History and
        local checks continue. The independent watchdog stays active.
      </Muted>
      {active ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">Ends {new Date(m.policy.quietUntil).toLocaleString()}</p>
          <Button disabled={busy || !!draft} onClick={() => void save({ ...value, quietUntil: 0 })}>
            End maintenance
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <SelectField
            label="Mute"
            value={warningsOnly ? "warnings" : "all"}
            onChange={(e) => setWarningsOnly(e.target.value === "warnings")}
          >
            <option value="warnings">Warnings only</option>
            <option value="all">All alerts</option>
          </SelectField>
          <SelectField
            label="Duration"
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
          >
            {[30, 60, 240, 720, 1440, 10080].map((n) => (
              <option key={n} value={n}>
                {n === 30 ? "30 minutes" : n >= 1440 ? `${n / 1440} day(s)` : `${n / 60} h`}
              </option>
            ))}
          </SelectField>
          <Button
            disabled={busy || !!draft}
            onClick={() =>
              void save({
                ...value,
                quietUntil: Date.now() + duration * 60000,
                quietWarningsOnly: warningsOnly,
              })
            }
          >
            Start maintenance
          </Button>
        </div>
      )}
      {draft && <Muted>Save or discard your edits before changing the maintenance window.</Muted>}
      <form
        className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-700"
        onSubmit={(e) => {
          e.preventDefault();
          void save(value);
        }}
      >
        <details>
          <summary className="cursor-pointer font-semibold">
            Alert thresholds and power costs
          </summary>
          <div className="my-3 space-y-2">
            <Muted>
              CPU and memory require two reports. RAM at zero uses the lower of 10% available or
              4096 MiB. Critical memory protection stays on.
            </Muted>
            <Muted>
              Delay applies to resource, storage, network, backup and endpoint warnings. Critical
              alerts skip it. Zero disables delay, reminders, fallback power or cost. Choose
              individual events in Alerts.
            </Muted>
          </div>
          <fieldset disabled={busy} className="grid min-w-0 gap-3 @md:grid-cols-2 @3xl:grid-cols-3">
            {fields.map(([key, label, min, max]) => (
              <TextField
                key={key}
                type="number"
                label={label}
                required
                min={min}
                max={max}
                step={["daysLeft", "holdSeconds", "remindMinutes"].includes(key) ? 1 : "any"}
                value={Number.isFinite(value[key]) ? value[key] : ""}
                onChange={(e) => edit({ [key]: e.target.valueAsNumber })}
              />
            ))}
          </fieldset>
        </details>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              disabled={busy || (!connected && !value.weekly)}
              checked={value.weekly}
              onChange={(e) => edit({ weekly: e.target.checked })}
            />
            Weekly Discord summary
          </label>
          <Muted>
            Mondays from 08:00 UTC. Includes issue counts, repairs and storage trends.{" "}
            {connected ? "" : "Connect Discord and select events in Alerts first."}
            {m.lastWeekly ? ` Last attempt ${new Date(m.lastWeekly).toLocaleString()}` : ""}
          </Muted>
          <Button size="sm" disabled={busy} onClick={() => void summary()}>
            Preview this week
          </Button>
          {preview && (
            <p className="whitespace-pre-line rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-950">
              {preview}
            </p>
          )}
        </div>
        {previous && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold">Last settings change</summary>
            <ul className="my-2 space-y-1 text-sm">
              {changed.map((k) => (
                <li key={k}>
                  {fields.find((f) => f[0] === k)?.[1] ??
                    (k === "quietUntil"
                      ? "Maintenance end"
                      : k === "weekly"
                        ? "Weekly summary"
                        : "Warnings only")}{" "}
                  · {format(k, previous[k])} → {format(k, m.policy[k])}
                </li>
              ))}
            </ul>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                edit({
                  ...previous,
                  quietUntil: m.policy.quietUntil,
                  quietWarningsOnly: m.policy.quietWarningsOnly,
                });
                setNotice(
                  "Previous preferences loaded. Maintenance stays unchanged. Review and save below.",
                );
              }}
            >
              Load previous preferences
            </Button>
          </details>
        )}
        <ErrorText>{error}</ErrorText>
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" type="submit" disabled={busy || !draft}>
            Save monitoring settings
          </Button>
          {draft && (
            <Button
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setError("");
                setNotice("");
              }}
            >
              Discard edits
            </Button>
          )}
          <Button variant="ghost" onClick={history}>
            Full history
          </Button>
        </div>
      </form>
    </Card>
  );
}

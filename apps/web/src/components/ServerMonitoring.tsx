import {
  guides,
  type MaintenancePolicy,
  type Monitoring,
  powerEstimate,
  type Sensor,
  type ServerDetail,
  type SoftwarePlan,
  type SoftwareProfile,
} from "@shipmate/core";
import { useState } from "react";
import { errorMessage, request } from "../api.js";
import { href } from "../router.js";
import { MaintenanceEditor } from "./MaintenanceEditor.js";
import { MonitoringSettings } from "./MonitoringSettings.js";
import { Doctor } from "./ServerOverview.js";
import { matchProfile } from "./ServerPlanner.js";
import { Badge, Button, Card, cx, ErrorText, Muted, SelectField } from "./ui.js";

const box = "rounded-xl border border-slate-200 p-3 dark:border-slate-700";
const link = "text-accent-700 underline underline-offset-2 dark:text-accent-300";
type Props = {
  host: ServerDetail;
  hosts: ServerDetail[];
  select: (id: string) => void;
  reload: () => Promise<void>;
  history: () => void;
};
const columns = ["Issues", "CPU", "RAM", "Disk", "Power", "Checks"] as const;
type Column = (typeof columns)[number];
const storageKey = "shipmate.monitoring.columns";
function readColumns() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (Array.isArray(stored)) return columns.filter((k) => stored.includes(k));
  } catch {}
  return columns.slice();
}
const pct = (n?: number) => (n === undefined ? "—" : `${Math.round(n)}%`);
function compare(host: ServerDetail) {
  const { totalMiB, availableMiB, monitoring: m } = host;
  const watts = m?.sensors?.checks.find((c) => c.kind === "power")?.watts;
  return {
    Issues: host.findings.filter((f) => f.severity !== "info").length,
    CPU: pct(host.cpuPercent),
    RAM: pct(
      totalMiB && availableMiB !== undefined ? 100 * (1 - availableMiB / totalMiB) : undefined,
    ),
    Disk: pct(host.diskUsedPercent),
    Power: watts !== undefined ? `${watts} W` : m?.policy.watts ? `~${m.policy.watts} W` : "—",
    Checks: m?.sensors
      ? `${m.sensors.checks.length} / ${m.sensors.checks.length + m.sensors.unavailable.length}`
      : "—",
  };
}
function Compare({ host, hosts, select }: Pick<Props, "host" | "hosts" | "select">) {
  const [visible, setVisible] = useState<Column[]>(readColumns);
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Server comparison</h3>
        <Muted>Choose a server to inspect it</Muted>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
        {columns.map((k) => (
          <label key={k} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={visible.includes(k)}
              onChange={(e) => {
                const next = columns.filter((c) =>
                  k === c ? e.target.checked : visible.includes(c),
                );
                setVisible(next);
                try {
                  localStorage.setItem(storageKey, JSON.stringify(next));
                } catch {}
              }}
            />
            {k}
          </label>
        ))}
      </div>
      <div className="grid gap-2 @3xl:grid-cols-2">
        {hosts.map((h) => {
          const values = compare(h);
          return (
            <button
              type="button"
              key={h.id}
              className={cx(
                box,
                "space-y-2 text-left hover:border-accent-500",
                host.id === h.id &&
                  "border-accent-500 bg-accent-50 dark:border-accent-500 dark:bg-accent-950/40",
              )}
              aria-pressed={h.id === host.id}
              onClick={() => select(h.id)}
            >
              <span className="flex flex-wrap items-center justify-between gap-2">
                <strong>{h.name}</strong>
                <Badge tone={h.online ? "ok" : "neutral"}>{h.online ? "Online" : "Offline"}</Badge>
              </span>
              <span className="flex flex-wrap gap-x-5 gap-y-2">
                {visible.map((k) => (
                  <span className="text-xs" key={k}>
                    {k}
                    <strong className="block text-sm tabular-nums">
                      {!h.online && k !== "Issues" ? "—" : values[k]}
                    </strong>
                  </span>
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function Agents({ host, reload }: Pick<Props, "host" | "reload">) {
  const [selected, setSelected] = useState("");
  const agent = host.agents.find((a) => a.slug === selected) ?? host.agents[0];
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function save(policy: MaintenancePolicy) {
    if (!agent) return;
    if (
      policy.restartTargets.length &&
      !window.confirm(
        "Permit automatic starts without a new approval for " +
          policy.restartTargets.join(", ") +
          " on " +
          host.name +
          "? Exclude critical workloads.",
      )
    )
      return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(
        "PUT",
        `/api/crew/${encodeURIComponent(agent.slug)}/hosts/${host.id}/maintenance`,
        policy,
      );
      await reload();
      setNotice(`Policy saved for ${agent.name}.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="space-y-3">
      <h3 className="font-semibold">Agent supervision</h3>
      <div className="grid gap-2 text-sm @2xl:grid-cols-3">
        {[
          [
            "Monitor",
            "Inspect access lets an agent read evidence. Enable monitoring below for notifications.",
          ],
          [
            "Assisted",
            "Manage access adds repair proposals. Each chat change needs your approval.",
          ],
          [
            "Automatic",
            "Select eligible failed containers under Maintenance policy. Only those starts can run unattended.",
          ],
        ].map(([title, body]) => (
          <div key={title} className={box}>
            <strong>{title}</strong>
            <Muted>{body}</Muted>
          </div>
        ))}
      </div>
      {agent ? (
        <div>
          <div className="flex flex-wrap items-end gap-3">
            <SelectField
              className="min-w-0 flex-1"
              label="Agent with access"
              value={agent.slug}
              disabled={busy}
              onChange={(e) => {
                setSelected(e.target.value);
                setNotice("");
                setError("");
              }}
            >
              {host.agents.map((a) => (
                <option key={a.slug} value={a.slug}>
                  {a.name} ·{" "}
                  {a.access === "inspect"
                    ? "Monitor"
                    : a.policy.restartTargets.length
                      ? "Automatic"
                      : "Assisted"}
                </option>
              ))}
            </SelectField>
            <a
              href={href(`/crew/${encodeURIComponent(agent.slug)}/settings`)}
              className={cx(link, "py-2 text-sm")}
            >
              Change access
            </a>
          </div>
          <MaintenanceEditor
            key={agent.slug + JSON.stringify(agent.policy)}
            host={{
              ...host,
              targets: host.targets.map((t) => t.name),
              access: agent.access,
              maintenance: agent.policy,
            }}
            busy={busy}
            save={(p) => void save(p)}
          />
        </div>
      ) : (
        <p className="text-sm">
          Start with Inspect only under{" "}
          <a href={href("/crew/captain/settings")} className={link}>
            Captain settings
          </a>{" "}
          or{" "}
          <a href={href("/crew")} className={link}>
            choose another agent
          </a>
          .
        </p>
      )}
      <ErrorText>{error}</ErrorText>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
    </Card>
  );
}

function reading(c: Sensor, m: Monitoring) {
  switch (c.kind) {
    case "endpoint":
      return [
        c.ok ? "Responding" : "Check failed",
        `${c.status ? `HTTP ${c.status}` : "No response"} · ${c.ms} ms`,
      ];
    case "smart":
      return [
        c.passed === undefined ? "Health unknown" : c.passed ? "SMART passed" : "SMART failed",
        (c.celsius === undefined ? "" : `${c.celsius} °C · `) +
          (c.pending ?? "—") +
          " pending · " +
          (c.uncorrectable ?? "—") +
          " uncorrectable",
      ];
    case "volume": {
      const v = m.volumes.find((v) => v.name === c.name);
      return [
        `${c.freeGiB.toFixed(1)} of ${c.totalGiB.toFixed(1)} GiB free`,
        v?.dailyGiB == null
          ? "Learning growth · at least 24 h"
          : v.days == null
            ? "No net growth"
            : `${v.dailyGiB.toFixed(2)} GiB/day · ~${v.days} days left`,
      ];
    }
    case "backup":
      return [
        !c.ok ? "Missing or failed" : c.ageHours > m.policy.backupHours ? "Overdue" : "Present",
        c.ageHours +
          " h · " +
          (c.verified ? "Checksum matched" : "Integrity unconfirmed") +
          " · Restore untested",
      ];
    case "temperature":
      return [`${c.celsius} °C`, `Warning at ${m.policy.temperature} °C`];
    case "ping":
      return [c.loss === 100 ? "No replies" : `${c.ms} ms`, `${c.loss}% loss`];
    case "network":
      return [`${c.rxMbps.toFixed(2)} Mbps in`, `${c.txMbps.toFixed(2)} Mbps out`];
    case "power":
      return [`${c.watts} W`, estimate(c.watts, m.policy.rate)];
  }
}
function estimate(w: number, r: number) {
  const { kwh, cost } = powerEstimate(w, r);
  return `30 days at this load · ${kwh.toFixed(1)} kWh${r ? ` · $${cost.toFixed(2)}` : ""}`;
}

function Sensors({ m, host }: { m: Monitoring; host: ServerDetail }) {
  const { sensors, policy } = m;
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Host checks</h3>
        <Badge
          tone={
            sensors
              ? sensors.unavailable.length || m.incomplete?.length
                ? "warn"
                : "ok"
              : m.received
                ? "warn"
                : "neutral"
          }
        >
          {sensors
            ? `Sampled ${new Date(m.received ?? 0).toLocaleTimeString()}`
            : m.received
              ? "Stale or awaiting fresh data"
              : "Companion optional"}
        </Badge>
      </div>
      {!sensors && (
        <Muted>
          Use the companion below to add app requests, drive health, mount forecasts, backup checks,
          power and network readings. Core monitoring works independently.
        </Muted>
      )}
      <div className="grid gap-2 @lg:grid-cols-2 @4xl:grid-cols-3">
        {sensors?.checks.map((c) => {
          const [label, value] = reading(c, m);
          const flagged = host.findings.some((f) => f.target === c.name && f.severity !== "info");
          return (
            <div
              className={cx(box, flagged && "border-amber-400 dark:border-amber-600")}
              key={c.name}
            >
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {c.name} · {c.kind}
              </p>
              <p className="my-1 font-semibold tabular-nums">{label}</p>
              <Muted>{value}</Muted>
            </div>
          );
        })}
        {!!policy.watts && !sensors?.checks.some((c) => c.kind === "power") && (
          <div className={box}>
            <p className="text-xs">Manual estimate</p>
            <p className="my-1 font-semibold">{policy.watts} W</p>
            <Muted>{estimate(policy.watts, policy.rate)}</Muted>
          </div>
        )}
      </div>
      {!!sensors?.unavailable.length && (
        <p className="text-sm text-amber-700 dark:text-amber-300">
          Unavailable · {sensors.unavailable.join(", ")}. Check local permissions, mounts or standby
          status.
        </p>
      )}
      {!!m.incomplete?.length && (
        <Muted>
          Partial SMART data · {m.incomplete.join(", ")}. Prior faults need a complete report.
        </Muted>
      )}
      <Setup />
    </Card>
  );
}
const example = JSON.stringify(
  {
    cache: { kind: "volume", path: "/mnt/cache" },
    web: { kind: "endpoint", url: "http://127.0.0.1:8080/health", status: 200 },
    lan: { kind: "network", interface: "eth0" },
  },
  null,
  2,
);
function Setup() {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold text-accent-700 dark:text-accent-300">
        Set up sensors and an independent watchdog
      </summary>
      <div className="mt-3 space-y-3">
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            On the Linux host, find the private folder containing <code>connector.json</code>. Keep
            the connector running. Use Python 3.9 or later.
          </li>
          <li>
            <a className={link} download href="/api/servers/companion.py">
              Download shipmate-monitor.py
            </a>{" "}
            and{" "}
            <a
              className={link}
              download="monitor.json"
              href={`data:application/json;charset=utf-8,${encodeURIComponent(example)}`}
            >
              the example monitor.json
            </a>
            . Put both in that folder. Replace the examples with your own mount, interface and
            read-only endpoint. Remove unused checks.
          </li>
          <li>
            Match the endpoint label to the workload name for repair verification. Exclude
            credentials and private names. Run these commands in the folder, checking the output
            before uploading.
          </li>
        </ol>
        <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs leading-6 text-slate-100">
          {
            "python3 -I shipmate-monitor.py --check\npython3 -I shipmate-monitor.py --once\npython3 -I shipmate-monitor.py"
          }
        </pre>
        <p>
          Keep one copy running under your service manager. Stop it and run with{" "}
          <code>--retire</code> to disable sample expectations and erase capacity samples. Issue
          history stays.
        </p>
        <p>
          <strong>Optional watchdog</strong> · Put only the Python script on another device, such as
          a Raspberry Pi. Set its private SHIPMATE_WATCH_WEBHOOK environment variable. Run{" "}
          <code>python3 -I shipmate-monitor.py --watch https://your-shipmate-host</code>. It checks
          every minute and reports three misses and recovery independently of maintenance settings.
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {Object.values(guides).map(([title, url]) => (
            <a key={url} className={link} href={url} target="_blank" rel="noreferrer">
              {title} ↗
            </a>
          ))}
        </div>
      </div>
    </details>
  );
}

function Updates({ host }: { host: ServerDetail }) {
  const targets = host.targets.filter((t) => t.image);
  const [selected, setSelected] = useState("");
  const work = targets.find((t) => t.name === selected) ?? targets[0];
  const [plan, setPlan] = useState<SoftwarePlan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!host.online || !work || !["unraid", "docker"].includes(host.platform)) return null;
  async function check() {
    if (!work) return;
    setBusy(true);
    setError("");
    setPlan(null);
    try {
      const url = `/api/servers/${host.id}/software`;
      const { profiles } = await request<{ profiles: SoftwareProfile[] }>("GET", url);
      const profile = matchProfile(profiles, work.image);
      if (!profile)
        throw new Error(
          "No reviewed profile for this image. Confirm the publisher and version with its official manual.",
        );
      const { plan } = await request<{ plan: SoftwarePlan }>(
        "POST",
        url,
        { app: profile.id, target: work.name },
        45000,
      );
      if (plan.mode !== "update" || plan.target !== work.name || plan.installedImage !== work.image)
        throw new Error("Workload changed. Refresh before reviewing.");
      setPlan(plan);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="space-y-3">
      <h3 className="font-semibold">Review an update</h3>
      <Muted>
        Check official releases and migration notes before asking an agent for a plan. Review
        breaking changes, backups and rollback in App planner.
      </Muted>
      <div className="flex flex-wrap items-end gap-3">
        <SelectField
          className="min-w-0 flex-1"
          label="Reported image"
          disabled={busy}
          value={work.name}
          onChange={(e) => {
            setSelected(e.target.value);
            setPlan(null);
            setError("");
          }}
        >
          {targets.map((t) => (
            <option key={t.name} value={t.name}>
              {t.name} · {t.image}
            </option>
          ))}
        </SelectField>
        <Button disabled={busy} onClick={() => void check()}>
          {busy ? "Checking…" : "Check release"}
        </Button>
      </div>
      <ErrorText>{error}</ErrorText>
      {plan &&
        (plan.target !== work.name || plan.installedImage !== work.image ? (
          <Muted>Image changed. Recheck the release.</Muted>
        ) : (
          <div className="space-y-2 text-sm">
            <strong>
              Release {plan.version ?? "unverified"} · {plan.comparison}
            </strong>
            {plan.warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
            {plan.sources.map((s) => (
              <details key={s.url}>
                <summary className="cursor-pointer">
                  {s.label} · {s.verified ? "Verified source" : "Unverified"}
                </summary>
                {s.excerpt && <p>{s.excerpt}</p>}
                {s.url.startsWith("https://") && (
                  <a className={link} href={s.url} rel="noreferrer" target="_blank">
                    Read original ↗
                  </a>
                )}
              </details>
            ))}
            <ol className="list-decimal pl-5">
              {plan.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        ))}
    </Card>
  );
}
export function ServerMonitoring(props: Props) {
  const { host, hosts, history } = props;
  const m = host.monitoring;
  return (
    <div className="space-y-4">
      {m && m.policy.quietUntil > Date.now() && (
        <p
          className={cx(
            box,
            "bg-amber-50 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200",
          )}
        >
          Maintenance until {new Date(m.policy.quietUntil).toLocaleString()} ·{" "}
          {m.policy.quietWarningsOnly ? "Critical alerts only" : "Alerts muted"} · Automatic starts
          paused
        </p>
      )}
      <Doctor host={host} flaggedOnly />
      {!!m?.pending.length && (
        <Card>
          <h3 className="font-semibold">Verifying repairs</h3>
          {m.pending.map((p) => (
            <p className="my-2 text-sm" key={p.target}>
              {p.target} · {p.action} · awaiting fresh evidence since{" "}
              {new Date(p.since).toLocaleTimeString()}
            </p>
          ))}
          <Button size="sm" onClick={history}>
            Review history
          </Button>
        </Card>
      )}
      <Agents {...props} />
      {hosts.length > 1 && <Compare {...props} />}
      {m && <Sensors host={host} m={m} />}
      <Updates host={host} />
      {m && <MonitoringSettings host={host} m={m} reload={props.reload} history={history} />}
    </div>
  );
}

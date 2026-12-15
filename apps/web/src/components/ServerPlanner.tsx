import type {
  ServerDetail,
  ServerWorkload,
  SoftwarePlan,
  SoftwareProfile,
  SoftwareRequest,
} from "@shipmate/core";
import { useRef, useState } from "react";
import { errorMessage, request } from "../api.js";
import { copyText } from "../lib/clipboard.js";
import { useResource } from "../lib/useResource.js";
import { NavIcon } from "./icons.js";
import {
  Badge,
  Button,
  Card,
  cx,
  ErrorText,
  focusRing,
  Loading,
  Muted,
  SelectField,
  TextField,
} from "./ui.js";

type Host = { host: ServerDetail };
type Draft = {
  mode: "install" | "update";
  app: string;
  target: string;
  hostPort: string;
  version: string;
};
const small = "text-xs leading-relaxed text-slate-600 dark:text-slate-400";
const label = "text-xs font-semibold text-slate-700 dark:text-slate-200";
const warning =
  "rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/50 dark:text-amber-200";
const namePattern = String.raw`[a-z][a-z0-9\-]{0,47}`;

function draftFor(mode: Draft["mode"], profile?: SoftwareProfile, target?: ServerWorkload): Draft {
  return {
    mode,
    app: profile?.id ?? "",
    target: target?.name ?? (profile?.id === "podinfo" ? "sm-podinfo" : (profile?.id ?? "")),
    hostPort: String(target?.ports?.find((port) => port >= 1024) ?? profile?.port ?? ""),
    version: "",
  };
}

/** Match only known repositories. A container name alone doesn't identify a publisher. */
export function matchProfile(profiles: SoftwareProfile[], image?: string) {
  const repo = image?.replace(/^(index\.)?docker\.io\//, "").split(/[:@]/)[0];
  return profiles.find((p) => p.repository === repo || (repo && p.aliases?.includes(repo)));
}

export function ServerPlanner({ host }: Host) {
  if (host.platform !== "docker" && host.platform !== "unraid") {
    return (
      <Card>
        <h2 className="mb-1 font-semibold">Docker app planner</h2>
        <Muted>
          Choose an Unraid or Linux Docker host to review apps.{" "}
          {host.platform === "proxmox"
            ? "For containers inside a VM, pair the guest separately."
            : "Manage native Apps in the TrueNAS console."}
        </Muted>
      </Card>
    );
  }
  if (!host.online)
    return (
      <Card>
        <h2 className="mb-1 break-all font-semibold">Reconnect {host.name}</h2>
        <Muted>Wait for a current server report to check ports and review app releases.</Muted>
      </Card>
    );
  return <Catalog key={host.id} host={host} />;
}

function Catalog({ host }: Host) {
  const path = `/api/servers/${encodeURIComponent(host.id)}/software`;
  const { loading, error, data, reload } = useResource(
    () => request<{ profiles: SoftwareProfile[] }>("GET", path, undefined, 20000),
    [path],
  );
  if (loading)
    return (
      <Card>
        <Loading label="Loading app profiles…" />
      </Card>
    );
  if (!data?.profiles.length || error)
    return (
      <Card className="space-y-3">
        <ErrorText>{error ?? "No app profiles are available."}</ErrorText>
        <Button onClick={() => void reload()}>Try again</Button>
      </Card>
    );
  return <PlanForm host={host} profiles={data.profiles} path={path} />;
}

function PlanForm({ host, profiles, path }: Host & { profiles: SoftwareProfile[]; path: string }) {
  const [draft, setDraft] = useState(() => draftFor("install", profiles[0]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ stamp: string; plan: SoftwarePlan } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const editing = draft.mode === "update";
  const configured = host.targets.filter((t) => !t.sshOnly);
  const target = configured.find((t) => t.name === draft.target);
  const profile = profiles.find((p) => p.id === draft.app);
  const hostPort = Number(draft.hostPort);
  const match = editing && matchProfile(profiles, target?.image);
  const tags =
    profile?.releases && !host.native
      ? host.images
          .filter((image) => image.startsWith(`${profile.repository}:`))
          .flatMap((image) => image.match(/:v?(\d+\.\d+\.\d+)$/)?.slice(1) ?? [])
      : [];
  const occupied = host.targets.filter(
    (t) => t.ports?.includes(hostPort) && (!editing || t !== target),
  );
  // A heartbeat by itself is harmless. A changed version, occupied port or target invalidates the plan.
  const stamp = JSON.stringify([
    host.version,
    host.native,
    target?.image,
    host.targets.map((t) => [t.name, t.ports]),
  ]);
  const stale = result && result.stamp !== stamp;
  const problem =
    editing && !target
      ? "Select a reported container to check for updates."
      : match && match.id !== profile?.id
        ? "The reported image changed. Select the matching app to check again."
        : !editing && host.targets.some((t) => t.name.toLowerCase() === draft.target)
          ? "This name is already in use. Choose a new name or review the existing container."
          : null;

  function change(next: Draft) {
    setDraft(next);
    setResult(null);
    setError(null);
  }
  function review(t?: ServerWorkload) {
    change(draftFor("update", matchProfile(profiles, t?.image), t));
  }
  async function research() {
    if (!profile || problem || busy) return;
    const body: SoftwareRequest = {
      app: profile.id,
      target: draft.target,
      hostPort,
      ...(draft.version && profile.releases ? { version: draft.version } : {}),
    };
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      const { plan } = await request<{ plan: SoftwarePlan }>("POST", path, body, 45000);
      if (
        plan.mode !== draft.mode ||
        plan.target !== draft.target ||
        plan.profile.id !== profile.id
      ) {
        throw new Error("The target changed during this check. Refresh the server and try again.");
      }
      setResult({ stamp, plan });
      const el = panel.current;
      if (el && el.getBoundingClientRect().top > window.innerHeight * 0.7)
        el.scrollIntoView({ block: "start" });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="@container overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-700/80 dark:bg-slate-900">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-700">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <span className="text-accent-700 dark:text-accent-300">
            <NavIcon name="sandbox" size={20} />
          </span>
          App planner
        </h2>
        <div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {(["install", "update"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              disabled={busy}
              aria-pressed={mode === draft.mode}
              className={cx(
                "rounded-md px-3 py-2 text-sm font-medium transition-colors",
                focusRing,
                mode === draft.mode
                  ? "bg-white text-accent-800 shadow-xs dark:bg-slate-700 dark:text-accent-200"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white",
              )}
              onClick={() => {
                if (mode === draft.mode) return;
                if (mode === "install") change(draftFor(mode, profile ?? profiles[0]));
                else
                  review(
                    target ??
                      configured.find((t) => matchProfile(profiles, t.image)) ??
                      configured[0],
                  );
              }}
            >
              {mode === "install" ? "New install" : "Updates"}
            </button>
          ))}
        </div>
      </header>
      {editing && !configured.length ? (
        <div className="space-y-2 p-5">
          <h3 className="font-medium">No containers to review</h3>
          <Muted>
            Add a container to the connector’s target list and wait for the next report.
          </Muted>
        </div>
      ) : (
        <div className="grid @3xl:grid-cols-[20rem_minmax(0,1fr)]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void research();
            }}
            className="min-w-0 border-b border-slate-200 bg-slate-50/70 p-4 @3xl:border-r @3xl:border-b-0 dark:border-slate-700 dark:bg-slate-950/30"
          >
            <fieldset disabled={busy} className="min-w-0 space-y-4">
              {editing && (
                <SelectField
                  label="Container"
                  required
                  value={target?.name ?? ""}
                  onChange={(e) => review(configured.find((t) => t.name === e.target.value))}
                  hint={
                    target?.image && <span className="break-all font-mono">{target.image}</span>
                  }
                >
                  <option disabled value="">
                    Choose a container
                  </option>
                  {configured.map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                </SelectField>
              )}
              <SelectField
                label="App"
                required
                value={draft.app}
                disabled={!!match && match.id === draft.app}
                onChange={(e) =>
                  change(
                    draftFor(
                      draft.mode,
                      profiles.find((p) => p.id === e.target.value),
                      editing ? target : undefined,
                    ),
                  )
                }
                hint={
                  editing && !match
                    ? "No matching image was detected. Select a profile to review its documentation."
                    : undefined
                }
              >
                <option disabled value="">
                  Choose an app
                </option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </SelectField>
              {!editing && (
                <TextField
                  required
                  label="Container name"
                  value={draft.target}
                  maxLength={48}
                  pattern={namePattern}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  hint="Start with a lowercase letter. Use lowercase letters, numbers and hyphens."
                  onChange={(e) => change({ ...draft, target: e.target.value })}
                />
              )}
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  required
                  label="Host port"
                  type="number"
                  min={1024}
                  max={65535}
                  step={1}
                  inputMode="numeric"
                  value={draft.hostPort}
                  onChange={(e) => change({ ...draft, hostPort: e.target.value })}
                />
                <TextField
                  label="Version"
                  placeholder={profile?.releases ? "Stable" : "Manual"}
                  value={draft.version}
                  disabled={!profile?.releases}
                  maxLength={25}
                  autoCapitalize="none"
                  spellCheck={false}
                  title={
                    profile?.id === "jellyfin"
                      ? "Use a numeric version like 12.4 or 12.4.1"
                      : "Use a numeric version like 1.2.3"
                  }
                  pattern={
                    profile?.id === "jellyfin"
                      ? "[0-9]+[.][0-9]+([.][0-9]+)?"
                      : "[0-9]+[.][0-9]+[.][0-9]+"
                  }
                  onChange={(e) => change({ ...draft, version: e.target.value })}
                />
              </div>
              {profile && (
                <p className={small}>
                  {profile.releases
                    ? "Leave the version blank to look up the current stable release."
                    : "Check the publisher’s site for available versions."}
                </p>
              )}
              {problem && <p className={warning}>{problem}</p>}
              <ErrorText>{error}</ErrorText>
              <Button
                variant="primary"
                type="submit"
                disabled={!!problem || !profile || busy}
                className="w-full"
              >
                <NavIcon name="search" size={16} />
                {busy ? "Checking sources…" : editing ? "Review release" : "Check installation"}
              </Button>
              <p className={small}>Checks only. Nothing is installed or changed on your server.</p>
              {editing && target?.rollback && canManage(host, target.name) && host.backups && (
                <Prompt
                  key={target.name}
                  label="Copy rollback request"
                  text={`Check the rollback available for ${target.name} on ${host.name}. Review its backup, official instructions and risks. If supported, request my approval to roll back and verify the result.`}
                />
              )}
            </fieldset>
          </form>
          <div ref={panel} className="min-w-0 scroll-mt-4 p-4 @lg:p-5 [overflow-wrap:anywhere]">
            {busy ? (
              <Loading lines={5} label="Checking official documentation…" />
            ) : stale ? (
              <p className={warning}>
                The server report changed. Run the check again to refresh this plan.
              </p>
            ) : result ? (
              <SoftwareReview host={host} plan={result.plan} />
            ) : profile ? (
              <div className="space-y-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{profile.name}</h3>
                    {!editing && host.platform === "unraid" && profile.template && (
                      <Badge tone="accent">Unraid template</Badge>
                    )}
                  </div>
                  <Muted>{profile.description}</Muted>
                  <p className={cx(small, "break-all font-mono")}>{profile.repository}</p>
                </div>
                <PortRoute
                  host={host}
                  hostPort={hostPort}
                  containerPort={profile.port}
                  target={draft.target}
                />
                {!!occupied.length && (
                  <p className={warning}>
                    Port {hostPort} is already reported by {occupied.map((t) => t.name).join(", ")}.
                    Choose another port.
                  </p>
                )}
                <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  {editing
                    ? "Compare the reported image with the publisher’s release, review compatibility notes and plan a backup."
                    : "Review the app’s official instructions, storage requirements and port conflicts before you install."}
                </p>
                <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-700">
                  <h4 className="flex items-center gap-2 text-sm font-semibold">
                    <NavIcon name="key" size={16} /> Connector access
                  </h4>
                  <p className={small}>
                    {host.native
                      ? "The native API supports research here. Install or update apps in the Unraid console."
                      : host.protectedTargets.includes(draft.target)
                        ? "This container is protected. Agents can review it only."
                        : !host.changes
                          ? "This connector is read-only. You can still check releases and plan installations."
                          : !canManage(host, draft.target)
                            ? "No agent has management access. You can review this plan yourself."
                            : editing && (!target?.managed || !host.backups)
                              ? "To request an update in chat, use a Shipmate test container with local backups enabled."
                              : "Chat changes require an allowed image and your approval. Only standalone test containers support image changes."}
                  </p>
                  {tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={label}>Allowed versions</span>
                      {[...new Set(tags)].map((tag) => (
                        <Button
                          key={tag}
                          size="sm"
                          aria-pressed={tag === draft.version}
                          variant={draft.version === tag ? "primary" : "secondary"}
                          onClick={() =>
                            change({ ...draft, version: tag === draft.version ? "" : tag })
                          }
                        >
                          {tag}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <Muted>Choose an app profile to review its official guide and releases.</Muted>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function PortRoute({
  host,
  target,
  hostPort,
  containerPort,
}: Host & { target: string; hostPort: number; containerPort: number }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-accent-100 bg-gradient-to-br from-accent-50 to-slate-50 p-3 text-accent-900 dark:border-accent-800/60 dark:from-accent-950/80 dark:to-slate-900 dark:text-accent-100">
      {[
        { name: host.name, icon: "providers", port: hostPort },
        { name: target, icon: "sandbox", port: containerPort },
      ].map(({ name, icon, port }, i) => (
        <div
          key={icon}
          className={cx("flex min-w-0 items-center gap-2", i === 0 ? "shrink" : "flex-1")}
        >
          {i === 1 && (
            <span
              aria-hidden="true"
              className="flex flex-1 items-center text-accent-600 dark:text-accent-400"
            >
              <span className="flex-1 border-t border-dashed border-current" />→
            </span>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-semibold tabular-nums">
              <NavIcon name={i === 0 ? "providers" : "sandbox"} size={17} />
              {port || "—"}
            </div>
            <p className="mt-1 max-w-28 truncate text-xs" title={name}>
              {name || "Container"}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

const statuses = {
  conflict: "Port in use by another workload",
  "in-use-by-target": "Reported on this container",
  "not-reported": "Port usage unavailable",
  "no-conflict-seen": "No reported conflict",
};
const comparisons = {
  new: "New install",
  newer: "Newer release",
  same: "Same release",
  older: "Older release",
  unknown: "Version uncertain",
};

function canManage(host: ServerDetail, name: string) {
  return (
    host.changes &&
    !host.native &&
    !host.protectedTargets.includes(name) &&
    host.agents.some((a) => a.access === "manage")
  );
}

function Prompt({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <Button
        size="sm"
        className="min-h-9"
        onClick={async () => {
          try {
            await copyText(text);
            setError(null);
            setCopied(true);
          } catch (err) {
            setError(errorMessage(err));
          }
        }}
      >
        <NavIcon name={copied ? "check" : "bridge"} size={15} />
        {copied ? "Copied for chat" : label}
      </Button>
      <ErrorText>{error}</ErrorText>
      <details open={!!error} className={small}>
        <summary className={cx("cursor-pointer", focusRing)}>Preview request</summary>
        <p className="mt-1 select-all [overflow-wrap:anywhere]">{text}</p>
      </details>
    </div>
  );
}

// Never put untrusted page excerpts in a chat instruction. This only copies a request.
function proposal(host: ServerDetail, plan: SoftwarePlan) {
  const { target, hostPort, containerPort, image, profile } = plan;
  const subject = `${target} on ${host.name}`;
  const verified = plan.sources.length && plan.sources.every((s) => s.verified);
  const reported = host.targets.find((t) => t.name === target);
  if (
    verified &&
    image &&
    host.images.includes(image) &&
    canManage(host, target) &&
    plan.portStatus !== "conflict"
  ) {
    if (
      plan.mode === "install" &&
      !reported &&
      host.targets.length < 100 &&
      plan.portStatus === "no-conflict-seen" &&
      !plan.mounts.length &&
      profile.template &&
      /^sm-[a-z0-9][a-z0-9-]{0,45}$/.test(target)
    ) {
      return {
        label: "Copy test launch request",
        text: `Inspect ${host.name} and review official instructions for ${image}. If suitable for a standalone test without storage, request my approval to launch ${subject} using ${image} with TCP 127.0.0.1:${hostPort} mapped to ${containerPort}. Verify the result.`,
      };
    }
    if (
      plan.mode === "update" &&
      plan.comparison === "newer" &&
      plan.version &&
      /^\d+\.\d+\.\d+$/.test(plan.version) &&
      plan.version.split(".")[0] === plan.installedVersion?.split(".")[0] &&
      reported?.managed &&
      reported.state === "running" &&
      reported.image === plan.installedImage &&
      reported.image?.startsWith(`${profile.repository}:`) &&
      host.images.includes(reported.image) &&
      target.startsWith("sm-") &&
      host.backups
    ) {
      return {
        label: "Copy update request",
        text: `Review the update for ${subject} to ${image}. Verify the vendor release notes, compatibility, backup and recovery steps. Only if supported, request my approval to update and verify the result.`,
      };
    }
  }
  const action =
    plan.mode === "install"
      ? `install ${profile.name} as ${subject} using host port ${hostPort}`
      : `update ${subject} with ${profile.name}`;
  return {
    label: "Copy review request",
    text: `Review how to ${action}${plan.version ? ` at version ${plan.version}` : ""}. Check official documentation, storage, dependencies, risks and recovery steps. Do not make any changes.`,
  };
}

function downloadTemplate(plan: SoftwarePlan) {
  if (!plan.templateXml) return;
  const url = URL.createObjectURL(
    new Blob([plan.templateXml], { type: "application/xml;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `my-${plan.target}.xml`;
  document.body.append(a);
  try {
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

export function SoftwareReview({ host, plan }: Host & { plan: SoftwarePlan }) {
  const chat = proposal(host, plan);
  const verified = plan.sources.filter((s) => s.verified).length;
  const update = plan.mode === "update";
  const uncertain = plan.portStatus === "conflict" || plan.portStatus === "not-reported";
  return (
    <div className="animate-fade-in space-y-4 text-sm">
      <div className="space-y-1">
        <div role="status" className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{plan.profile.name}</h3>
          <Badge
            tone={plan.comparison === "unknown" || plan.comparison === "older" ? "warn" : "accent"}
          >
            {comparisons[plan.comparison]}
          </Badge>
        </div>
        {update && (
          <p className={small}>
            Reported image · <code>{plan.installedImage ?? "Unavailable"}</code>
          </p>
        )}
        <p className={small}>
          {plan.image ? "Proposed image" : "Publisher release"} ·{" "}
          <code>{plan.image ?? plan.version ?? "Unverified"}</code>
        </p>
      </div>
      <div className="space-y-1.5">
        <PortRoute
          host={host}
          target={plan.target}
          hostPort={plan.hostPort}
          containerPort={plan.containerPort}
        />
        <p className={cx(small, uncertain && "font-semibold text-amber-800 dark:text-amber-300")}>
          TCP · {statuses[plan.portStatus]}
        </p>
      </div>
      {plan.mounts.length > 0 && (
        <div className="space-y-1">
          <h4 className={label}>Suggested storage · host → container</h4>
          {plan.mounts.map((m) => (
            <p className="font-mono text-xs leading-relaxed" key={m.container}>
              {m.host} → {m.container}
            </p>
          ))}
        </div>
      )}
      {plan.warnings.length > 0 && (
        <div className={warning}>
          <h4 className="font-semibold">Review before proceeding</h4>
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {plan.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {plan.steps.length > 0 && (
        <div>
          <h4 className="font-semibold">
            {update ? "Update checklist" : "Installation checklist"}
          </h4>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 marker:font-semibold marker:text-accent-700 dark:marker:text-accent-300">
            {plan.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      )}
      <details className="border-y border-slate-200 py-3 dark:border-slate-700">
        <summary className={cx("cursor-pointer font-medium", focusRing)}>
          Official sources · {verified} of {plan.sources.length} verified
        </summary>
        <ul className="mt-2 space-y-3">
          {plan.sources.map((s) => (
            <li key={s.url} className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {s.url.startsWith("https://") ? (
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className={cx(
                      "text-accent-800 underline underline-offset-2 dark:text-accent-300",
                      focusRing,
                    )}
                  >
                    {s.label} ↗
                  </a>
                ) : (
                  s.label
                )}
                {!s.verified && <Badge tone="warn">Unverified</Badge>}
              </div>
              {s.excerpt && (
                <blockquote
                  className={cx(small, "border-l-2 border-slate-300 pl-2 dark:border-slate-700")}
                >
                  {s.excerpt}
                </blockquote>
              )}
            </li>
          ))}
        </ul>
      </details>
      {host.platform === "unraid" &&
        !update &&
        plan.templateXml &&
        verified > 0 &&
        verified === plan.sources.length &&
        plan.portStatus !== "conflict" &&
        !host.protectedTargets.includes(plan.target) &&
        !host.targets.some((t) => t.name === plan.target) && (
          <div className="space-y-2">
            <Button variant="primary" onClick={() => downloadTemplate(plan)}>
              <NavIcon name="download" size={16} />
              Download Unraid template
            </Button>
            <details className={small}>
              <summary className={cx("cursor-pointer", focusRing)}>
                Preview my-{plan.target}.xml
              </summary>
              <pre className="mt-2 max-h-56 overflow-auto rounded-md bg-slate-100 p-3 whitespace-pre-wrap dark:bg-slate-800">
                {plan.templateXml}
              </pre>
            </details>
          </div>
        )}
      <div className="space-y-2">
        <p className={small}>
          {host.agents.some((agent) => agent.access !== "off")
            ? `Paste this request into a one-on-one chat with an agent that has access to ${host.name}.`
            : "Enable access for one agent before sharing this request in chat."}
        </p>
        <Prompt key={chat.text} {...chat} />
      </div>
    </div>
  );
}

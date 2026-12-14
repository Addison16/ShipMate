import {
  HOST_PLATFORMS,
  type HostPlatform,
  type HostSetup,
  type SetupProgress,
  type SetupTicket,
  setupProblem,
} from "@shipmate/core";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { ApiError, errorMessage, request } from "../api.js";
import { useThemeWords } from "../appearance.js";
import { copyText } from "../lib/clipboard.js";
import { useResource } from "../lib/useResource.js";
import { type IconName, NavIcon } from "./icons.js";
import { type Scope, ServerScope, WorkloadSelection, workloadNoun } from "./ServerScope.js";
import {
  Badge,
  Button,
  cx,
  ErrorText,
  Muted,
  SelectField,
  TextAreaField,
  TextField,
} from "./ui.js";

const labels: Record<HostPlatform, string> = {
  unraid: "Unraid",
  docker: "Docker Engine",
  proxmox: "Proxmox VE",
  truenas: "TrueNAS Apps",
};
const guide = "https://github.com/Addison16/ShipMate/blob/main/docs/";
const stages = ["Server", "Access", "Install", "Verify"];
type Pairing = { id: string; json: string } | SetupTicket;
const path = (ticket: Pairing) => `/api/hosts/setup/${ticket.id}`;

function Tip({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-accent-200 bg-accent-50 p-3.5 text-sm leading-relaxed text-accent-950 dark:border-accent-800 dark:bg-accent-950/50 dark:text-accent-100">
      <span className="mt-0.5 text-accent-700 dark:text-accent-300">
        <NavIcon name={icon} />
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function CopyButton({
  value,
  label,
  primary = false,
}: {
  value: string;
  label: string;
  primary?: boolean;
}) {
  const [state, setState] = useState<"ready" | "copied" | "failed">("ready");
  useEffect(() => {
    if (state !== "copied") return;
    const timeout = setTimeout(() => setState("ready"), 2400);
    return () => clearTimeout(timeout);
  }, [state]);
  return (
    <div className="min-w-0">
      <Button
        variant={primary ? "primary" : "secondary"}
        onClick={() =>
          void copyText(value).then(
            () => setState("copied"),
            () => setState("failed"),
          )
        }
      >
        <NavIcon name={state === "copied" ? "check" : "document"} size={16} />
        <span aria-live="polite">{state === "copied" ? "Copied" : label}</span>
      </Button>
      {state === "failed" && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer">Clipboard blocked. Reveal to copy manually</summary>
          <textarea
            aria-label={label}
            readOnly
            value={value}
            onFocus={(e) => e.target.select()}
            className="mt-1 w-full rounded-lg border p-2 font-mono text-xs"
          />
        </details>
      )}
    </div>
  );
}

function StepTitle({ n, children }: { n: number; children: ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 font-semibold">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-teal-700 text-xs text-white dark:bg-teal-300 dark:text-slate-950">
        {n}
      </span>
      {children}
    </h3>
  );
}

function TerminalStep({ plan }: { plan: HostSetup }) {
  const localUnraid = plan.platform === "unraid" && !plan.apiUrl;
  const title = plan.apiUrl
    ? "Open the Linux relay terminal"
    : {
        unraid: "Unraid → Terminal (>_)",
        docker: "Open the Linux Docker host terminal",
        proxmox: "Proxmox → Node → Shell",
        truenas: "TrueNAS → System → Shell",
      }[plan.platform];
  return (
    <div className="space-y-2">
      <StepTitle n={1}>{title}</StepTitle>
      {localUnraid ? (
        <div className="space-y-1 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          <p>
            <strong>Use the top toolbar.</strong> Avoid the Docker console.
          </p>
          <p>
            First, go to <strong>Shares → Add Share</strong>. Create or check{" "}
            <code className="font-bold">shipmate-admin</code>.
          </p>
          <p>
            <strong>SMB &amp; NFS export off.</strong> Keep it outside container mappings.
          </p>
        </div>
      ) : plan.apiUrl ? (
        <p>
          Use a dedicated key with INFO read and DOCKER read for containers.{" "}
          <strong>Check the destination before entering the key in the terminal.</strong>{" "}
          <a className="underline" href={`${guide}unraid-api.md`} target="_blank" rel="noreferrer">
            Key permissions ↗
          </a>
        </p>
      ) : (
        <Muted>
          {plan.platform === "proxmox"
            ? "Use the node that owns the VMs and LXC containers. Repeat setup on other nodes as needed."
            : plan.platform === "docker"
              ? "Use an account with access to Docker."
              : "Use the TrueNAS host shell with midclt and a private, persistent home directory. Avoid the shell inside an app."}
        </Muted>
      )}
    </div>
  );
}

function Install({
  plan,
  ticket,
  progress,
  busy,
  confirm,
  back,
}: {
  plan: HostSetup;
  ticket: Pairing;
  progress: ReturnType<typeof useResource<SetupProgress>>;
  busy: boolean;
  confirm: (targets: string[]) => void;
  back: () => void;
}) {
  const manual = "json" in ticket;
  const paired = progress.data?.host;
  const expired = !manual && progress.data?.pending === false && !paired;
  return (
    <>
      {progress.data?.containers ? (
        <WorkloadSelection
          platform={plan.platform}
          labels={progress.data.labels}
          containers={progress.data.containers}
          changes={plan.changes}
          busy={busy}
          confirm={confirm}
        />
      ) : progress.data?.selected ? (
        <Tip icon="terminal">
          <strong>Selection saved. Return to the terminal</strong> to finish the local check
          {plan.changes ? " and confirm the selected workloads" : ""}.{" "}
          {plan.logViewer && !!plan.targets.length && "Review the log sharing prompt there."}
        </Tip>
      ) : manual ? (
        <>
          <Tip icon="key">
            Save this private configuration now. This is the only copy of your connector token. Keep
            it out of chat, shared folders and command history.
          </Tip>
          <CopyButton label="Copy private JSON" value={ticket.json} primary />
          <p>
            Follow the{" "}
            <a
              className="underline"
              href={
                guide +
                (plan.apiUrl ? "unraid-api.md" : "server-management.md#2-set-up-the-host-read-only")
              }
              target="_blank"
              rel="noreferrer"
            >
              manual installation guide ↗
            </a>{" "}
            for the scripts and local check. Leave the connector running.
          </p>
        </>
      ) : paired ? (
        <Tip icon="terminal">
          The host has claimed the code. Waiting for its first live report. If it stays offline,
          check the private connector log and restart command printed in the terminal.
        </Tip>
      ) : expired ? (
        <Tip icon="refresh">
          This setup code is no longer active. Go back to generate a new command and code.
        </Tip>
      ) : (
        <>
          <TerminalStep plan={plan} />
          <div className="space-y-2">
            <StepTitle n={2}>Paste the command and press Enter</StepTitle>
            <Muted>This verifies and installs the connector on the host.</Muted>
            <div className="flex flex-wrap items-center gap-3">
              <CopyButton label="Copy setup command" value={ticket.command} primary />
              <a
                className="text-xs font-medium underline underline-offset-2"
                href="/api/host-connector/setup.sh"
                target="_blank"
                rel="noreferrer"
              >
                Review installer ↗
              </a>
            </div>
            <details className="text-xs">
              <summary className="cursor-pointer text-slate-600 dark:text-slate-300">
                Show command
              </summary>
              <pre className="mt-1 whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-3 leading-relaxed text-teal-100">
                {ticket.command}
              </pre>
            </details>
          </div>
          <div className="space-y-2">
            <StepTitle n={3}>Wait for “One-time code (hidden)”</StepTitle>
            <p>
              <strong>Paste the code only at this prompt.</strong> Typing stays hidden. Press Enter
              and follow the prompts.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <CopyButton label="Copy one-time code" value={ticket.code} />
              <span className="text-xs text-slate-600 dark:text-slate-300">
                Valid for {ticket.lifetime / 60000} minutes · Keep private
              </span>
            </div>
          </div>
          {plan.discover && (
            <Tip icon="search">
              <strong>Return here to choose {workloadNoun(plan.platform)}.</strong> Keep the
              terminal open while you select names.
            </Tip>
          )}
        </>
      )}
      <ErrorText>{progress.error}</ErrorText>
      {!expired && !progress.data?.containers && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium dark:bg-slate-800"
        >
          <span className="flex items-center gap-2">
            <span className="size-2 rounded-full bg-amber-500 motion-safe:animate-pulse" />
            {paired?.lastSeen
              ? "Report expired"
              : plan.discover && !progress.data?.selected
                ? `Waiting for ${workloadNoun(plan.platform)}`
                : "Waiting for a live report"}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={progress.loading}
            onClick={() => void progress.reload()}
          >
            Check again
          </Button>
        </div>
      )}
      {!expired && !progress.data?.containers && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Still waiting?</summary>
          <p className="mt-2">
            Check that the terminal can reach <strong>{plan.url}</strong>. For Unraid, verify the
            host port in Docker → Shipmate → Edit. For HTTPS, check the certificate and proxy. A
            failed checksum means the download did not match this release. Go back and start setup
            again.
          </p>
        </details>
      )}
      {!paired && !manual && (
        <Button disabled={busy} onClick={back}>
          <NavIcon name="back" size={16} />
          Back to settings
        </Button>
      )}
    </>
  );
}

export function ServerWizard({
  slug,
  onClose,
  existing,
}: {
  slug: string;
  onClose: (id?: string) => void;
  existing: string[];
}) {
  const words = useThemeWords();
  const modal = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [access, setAccess] = useState(false);
  const [platform, setPlatform] = useState<HostPlatform>("unraid");
  const [name, setName] = useState("tower");
  const [native, setNative] = useState(false);
  const [local, setLocal] = useState(true);
  const [port, setPort] = useState(() =>
    location.protocol === "http:" && location.port && location.port !== "5173"
      ? location.port
      : "3000",
  );
  const [origin, setOrigin] = useState(() =>
    location.protocol === "https:" ? location.origin : "",
  );
  const [tower, setTower] = useState("");
  const [scope, setScope] = useState<Scope>("host");
  const [confirmed, setConfirmed] = useState<string[] | null>(null);
  const [targets, setTargets] = useState("");
  const [logs, setLogs] = useState(false);
  const [changes, setChanges] = useState(false);
  const [ticket, setTicket] = useState<Pairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const progress = useResource<SetupProgress>(
    () => (ticket ? request("GET", path(ticket)) : Promise.resolve({ pending: true, host: null })),
    [ticket?.id],
    ticket ? 3000 : 0,
  );
  const host = progress.data?.host;
  const live = !!ticket && host?.id === ticket.id && host.online;
  const step = live ? 3 : ticket ? 2 : access ? 1 : 0;
  const unraid = platform === "unraid" && !native;
  const stage = progress.data?.containers
    ? "choose"
    : progress.data?.selected
      ? "confirmed"
      : String(step);
  const plan: HostSetup = {
    name: name.trim(),
    platform,
    changes: scope !== "host" && changes,
    ...(logs && scope !== "host" && !native && (platform === "docker" || unraid)
      ? { logViewer: true }
      : {}),
    ...(scope === "discover" ? { discover: true } : {}),
    url: local ? `http://127.0.0.1:${port}` : origin.trim().replace(/\/$/, ""),
    targets:
      scope === "manual"
        ? targets
            .split(/[,\n]/)
            .map((x) => x.trim())
            .filter(Boolean)
        : (confirmed ?? progress.data?.selected ?? []),
    ...(native ? { apiUrl: `${tower.trim().replace(/(\/graphql)?\/?$/, "")}/graphql` } : {}),
  };
  const agent = slug === "captain" ? words.captain : slug;
  const problem = existing.includes(plan.name)
    ? `The name “${plan.name}” is already paired. Choose another server name or review the existing connection.`
    : !local && !plan.url.startsWith("https://")
      ? "Use HTTPS when connecting from another machine."
      : setupProblem(
          access
            ? plan
            : { ...plan, targets: [], changes: false, logViewer: false, discover: false },
        );
  const intro = useRef<HTMLElement>(null);
  const unexpected =
    live &&
    (host.native !== native ||
      host.changes !== plan.changes ||
      host.platform !== plan.platform ||
      host.targets.some((name) => !plan.targets.includes(name)));
  const missing = live ? plan.targets.filter((t) => !host.targets.includes(t)) : [];

  useEffect(() => {
    const el = modal.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  useEffect(() => {
    if (intro.current?.dataset.step === stage) {
      intro.current.scrollTop = 0;
      intro.current.focus({ preventScroll: true });
    }
  }, [stage]);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [error]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && !ticket) setAccess(false);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function create(manual = false) {
    if (problem) {
      if (existing.includes(plan.name)) setAccess(false);
      setError(problem);
      return;
    }
    if (!access) {
      setError(null);
      setAccess(true);
      return;
    }
    if (!manual) {
      const created = await request<SetupTicket>("POST", "/api/hosts/setup", plan, 20_000);
      if (!created?.command || !created.code || !created.id)
        throw new Error(
          "Shipmate did not return a setup command. Check your version, sign-in and proxy.",
        );
      setTicket(created);
      return;
    }
    const { id, token } = await request<{ id: string; token: string }>("POST", "/api/hosts", {
      name: plan.name,
      platform,
    });
    const json = JSON.stringify(
      {
        url: plan.url,
        platform,
        token,
        targets: plan.targets,
        changes: false,
        images: [],
        diagnostics: false,
        ...(native
          ? {
              unraidApi: {
                url: plan.apiUrl,
                keyFile: "/home/shipmate-connector/unraid.key",
                array: false,
              },
            }
          : { disk: unraid ? "/mnt/user" : "/" }),
      },
      null,
      2,
    );
    setTicket({ id, json });
  }
  async function revoke() {
    if (ticket && "code" in ticket && !host) await request("DELETE", path(ticket));
  }
  function dismiss() {
    if (busy) return;
    if (
      ticket &&
      "json" in ticket &&
      !live &&
      !window.confirm("Have you saved the private JSON? Closing discards the only copy.")
    )
      return;
    void revoke().catch(() => {}); // Unused codes also expire on the server.
    onClose(ticket?.id);
  }
  return (
    <dialog
      ref={modal}
      aria-labelledby={title}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      className="m-auto w-[min(39rem,94vw)] max-h-[92dvh] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/55 backdrop:backdrop-blur-[3px] open:flex open:flex-col max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:pb-[var(--safe-bottom)] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <header className="shrink-0 space-y-4 bg-linear-to-br from-[#0e2136] to-[#163f58] px-4 py-4 text-white sm:px-6 sm:pt-5">
        <div className="flex items-center gap-3">
          <span className="rounded-lg bg-teal-300/10 p-2 text-teal-200">
            <NavIcon name="servers" size={21} />
          </span>
          <h2 id={title} className="flex-1 text-lg font-semibold">
            Connect a server
          </h2>
          <Button
            className="text-white! hover:bg-white/15!"
            variant="ghost"
            disabled={busy}
            onClick={dismiss}
          >
            Close
          </Button>
        </div>
        <ol aria-label="Setup progress" className="grid grid-cols-4 gap-2">
          {stages.map((item, index) => (
            <li
              key={item}
              aria-current={step === index ? "step" : undefined}
              className={cx(
                "space-y-1.5 text-xs font-medium",
                index === step ? "text-teal-200" : "text-slate-300",
              )}
            >
              <div
                className={cx("h-1 rounded-full", index <= step ? "bg-teal-300" : "bg-white/15")}
              />
              <div className="flex items-center gap-1">
                {index < step ? <NavIcon name="check" size={13} /> : index + 1} {item}
              </div>
            </li>
          ))}
        </ol>
      </header>
      <section
        ref={intro}
        data-step={stage}
        tabIndex={-1}
        aria-label={stages[step]}
        className={cx(
          "min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 pt-4 text-sm leading-relaxed outline-none [overflow-wrap:anywhere] sm:px-6 sm:pt-6",
          ticket ? "pb-4 sm:pb-6" : "scroll-pb-24",
        )}
      >
        {ticket ? (
          live ? (
            <>
              <Tip icon="check">
                <strong>{host.name} is online</strong>
                <br />
                {labels[host.platform]} {host.version} ·{" "}
                {host.changes ? "Changes require approval" : "Read-only"} · {host.targets.length}{" "}
                {host.targets.length === 1 ? "workload" : "workloads"}
              </Tip>
              <p>
                Confirm the version and names match your server.{" "}
                <strong>{host.targets.join(", ") || "Host status only"}</strong>
              </p>
              {missing.length > 0 && (
                <ErrorText>Missing workloads · {missing.join(", ")}</ErrorText>
              )}
              {unexpected && (
                <ErrorText>
                  The reported connection or workloads differ from setup. Keep access off and verify
                  the connector on the host.
                </ErrorText>
              )}
              {"code" in ticket && (
                <div className="space-y-2">
                  <p>
                    The connector runs in the background until the host reboots. Save the restart
                    command from the terminal.
                  </p>
                  {unraid && (
                    <CopyButton
                      label="Copy restart command"
                      value={`nohup bash /mnt/user/shipmate-admin/.shipmate-${plan.name}-${ticket.id.slice(0, 8)}/start.sh </dev/null >/dev/null 2>&1 &`}
                    />
                  )}
                </div>
              )}
              <ErrorText>{progress.error}</ErrorText>
              <h3 className="font-semibold">Choose agent access</h3>
              <p>
                Every agent starts off. You can give {agent} read-only access now.{" "}
                {host.changes &&
                  "For management, select Manage with approval in that agent’s server settings."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} variant="primary" onClick={() => onClose(host.id)}>
                  Finish without granting access
                </Button>
                <Button
                  disabled={busy || unexpected || missing.length > 0 || !!progress.error}
                  onClick={() =>
                    void run(async () => {
                      await request(
                        "PUT",
                        `/api/crew/${encodeURIComponent(slug)}/hosts/${host.id}`,
                        { access: "inspect" },
                      );
                      onClose(host.id);
                    })
                  }
                >
                  {agent} · Inspect only
                </Button>
              </div>
            </>
          ) : (
            <Install
              ticket={ticket}
              progress={progress}
              busy={busy}
              confirm={(names) =>
                void run(async () => {
                  await request("PUT", `${path(ticket)}/targets`, { targets: names }, 20_000);
                  setConfirmed(names);
                  progress.setData({ pending: true, host: null, selected: names });
                })
              }
              plan={plan}
              back={() =>
                void run(async () => {
                  await revoke();
                  setTicket(null);
                  setConfirmed(null);
                  progress.setData({ pending: true, host: null });
                })
              }
            />
          )
        ) : (
          <form
            className="space-y-3"
            inert={busy}
            onChange={() => setError(null)}
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) void run(() => create());
            }}
          >
            {!access ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <SelectField
                    label="Platform"
                    value={platform}
                    onChange={(e) => {
                      const p = e.target.value as HostPlatform;
                      setPlatform(p);
                      setNative(false);
                      setLocal(p === "unraid" || p === "docker");
                      setScope("host");
                      setLogs(false);
                      setTargets("");
                      setChanges(false);
                      setName(p === "unraid" ? "tower" : p);
                      setError(null);
                    }}
                  >
                    {HOST_PLATFORMS.map((p) => (
                      <option value={p} key={p}>
                        {labels[p]}
                      </option>
                    ))}
                  </SelectField>
                  <TextField
                    label="Server name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    maxLength={40}
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="tower"
                  />
                </div>
                {platform === "unraid" && (
                  <SelectField
                    label="Connection method"
                    value={native ? "api" : "host"}
                    onChange={(e) => {
                      const n = e.target.value === "api";
                      setNative(n);
                      setScope("host");
                      setLogs(false);
                      setLocal(!n);
                      setChanges(false);
                      setError(null);
                    }}
                  >
                    <option value="host">On Unraid · Local Docker tools</option>
                    <option value="api">Native Unraid API · Linux relay</option>
                  </SelectField>
                )}
                {native && (
                  <TextField
                    label="Unraid HTTPS address"
                    value={tower}
                    required
                    onChange={(e) => setTower(e.target.value)}
                    placeholder="https://tower.example.com"
                    hint="The Linux relay asks for the Unraid API key locally."
                  />
                )}
                <SelectField
                  label="Where does Shipmate run?"
                  value={local ? "local" : "remote"}
                  onChange={(e) => setLocal(e.target.value === "local")}
                >
                  <option value="local">
                    {unraid
                      ? "On this Unraid server"
                      : native
                        ? "On the Linux relay"
                        : "On this same host"}
                  </option>
                  <option value="remote">On another machine or behind HTTPS</option>
                </SelectField>
                {local ? (
                  <TextField
                    label="Shipmate host port"
                    value={port}
                    inputMode="numeric"
                    maxLength={5}
                    required
                    onChange={(e) => setPort(e.target.value)}
                    hint={
                      unraid
                        ? "Unraid → Docker → Shipmate → Edit. Enter the host port mapped to container port 3000."
                        : platform === "truenas"
                          ? "In TrueNAS Apps, open Shipmate and use the published Web UI port."
                          : platform === "proxmox"
                            ? "Only use this if the node itself serves Shipmate. For a VM or LXC, choose the HTTPS option above."
                            : "Use the published web port reachable from the host."
                    }
                  />
                ) : (
                  <TextField
                    label="Shipmate HTTPS address"
                    value={origin}
                    required
                    onChange={(e) => setOrigin(e.target.value)}
                    placeholder="https://shipmate.example.com"
                    hint={
                      platform === "proxmox"
                        ? "For Shipmate in a VM or LXC, use the direct HTTPS address of Shipmate. The node must be able to open it."
                        : platform === "truenas"
                          ? "Running Shipmate as an app on this NAS? Choose On this same host above and enter the published port."
                          : "Use an HTTPS address the connector can reach directly, without a path or redirect."
                    }
                  />
                )}
                <Tip icon="servers">
                  {local ? (
                    <>
                      From {unraid ? "Unraid" : "the host"} → <strong>{plan.url}</strong>.<br />
                      Keep using your usual address in the browser.
                    </>
                  ) : (
                    "The connector calls Shipmate directly. Keep its certificate trusted and forward the Authorization header through any proxy."
                  )}
                </Tip>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{plan.name}</strong>
                  <Badge>{labels[platform]}</Badge>
                  <Muted>{plan.url}</Muted>
                </div>
                <ServerScope
                  platform={platform}
                  scope={scope}
                  select={(choice) => {
                    setScope(choice);
                    setLogs(false);
                    setChanges(false);
                    setError(null);
                  }}
                />
                {scope === "manual" && (
                  <TextAreaField
                    label={
                      platform === "proxmox"
                        ? "Guest IDs"
                        : platform === "truenas"
                          ? "App IDs"
                          : "Container names"
                    }
                    rows={2}
                    value={targets}
                    onChange={(e) => setTargets(e.target.value)}
                    placeholder={platform === "proxmox" ? "vm:101, ct:100" : "media-test, demo"}
                    autoCapitalize="none"
                    spellCheck={false}
                    hint="Separate entries with commas or new lines."
                  />
                )}
                {scope !== "host" && (
                  <SelectField
                    label="What can the connector do?"
                    value={changes ? "changes" : "read"}
                    onChange={(e) => setChanges(e.target.value === "changes")}
                  >
                    <option value="read">Read status only (recommended)</option>
                    <option value="changes">Allow approved workload actions</option>
                  </SelectField>
                )}
                {scope !== "host" && (unraid || platform === "docker") && (
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                    <input
                      className="mt-1 size-4 shrink-0 accent-accent-700"
                      type="checkbox"
                      checked={logs}
                      onChange={(e) => setLogs(e.target.checked)}
                    />
                    <span>
                      <strong>Allow on-demand Docker logs</strong>
                      <span className="block text-xs leading-5 text-slate-600 dark:text-slate-300">
                        Owners can request recent lines for selected containers. Logs may contain
                        secrets. Confirm in the terminal.
                      </span>
                    </span>
                  </label>
                )}
                <Tip icon="key">
                  {changes ? (
                    "Confirm the list in the terminal, then grant management to an agent separately. Each chat change needs your approval."
                  ) : (
                    <>
                      <strong>Read-only.</strong> All agents start off.
                    </>
                  )}
                </Tip>
                {scope !== "discover" && !changes && !logs && (
                  <details>
                    <summary className="cursor-pointer text-xs font-medium">
                      Advanced · Manual installation
                    </summary>
                    <p className="my-2 text-xs">
                      For an existing runner, create a read-only private JSON file and install the
                      matching scripts yourself.
                    </p>
                    <Button disabled={busy || changes} onClick={() => void run(() => create(true))}>
                      Create connector
                    </Button>
                  </details>
                )}
              </>
            )}
            <div className="sticky bottom-0 z-10 space-y-2 border-t border-slate-200 bg-white py-3 dark:border-slate-700 dark:bg-slate-900">
              {error && (
                <div ref={feedback}>
                  <ErrorText>{error}</ErrorText>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                {access ? (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setAccess(false);
                    }}
                  >
                    <NavIcon name="back" size={15} />
                    Back
                  </Button>
                ) : (
                  <Muted>Step 1 of 4</Muted>
                )}
                <Button variant="primary" type="submit" disabled={busy}>
                  {busy ? "Working…" : access ? "Get setup command" : "Continue"}
                  <NavIcon name="chevron" size={16} />
                </Button>
              </div>
            </div>
          </form>
        )}
        {ticket && error && (
          <div ref={feedback}>
            <ErrorText>{error}</ErrorText>
          </div>
        )}
      </section>
    </dialog>
  );
}

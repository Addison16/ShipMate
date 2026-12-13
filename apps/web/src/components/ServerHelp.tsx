import type { HostPlatform } from "@shipmate/core";
import { type ReactNode, useId, useRef, useState } from "react";
import { useThemeWords } from "../appearance.js";
import { type IconName, NavIcon } from "./icons.js";
import { Button, cx, focusRing, SelectField } from "./ui.js";

type Connection = HostPlatform | "api";
type Props = { platform?: HostPlatform; native?: boolean };
const methods: Record<Connection, [string, string]> = {
  unraid: [
    "Unraid · On the host",
    "Run on Unraid with local Docker tools. Use a private, non-exported directory away from the flash drive and appdata. List exact container names in targets.",
  ],
  api: [
    "Unraid · Native API",
    "Use a trusted Linux machine. In Unraid → Settings → Management Access → API Keys, grant INFO and DOCKER read access to a dedicated key. Save it as a separate mode-600 file. Set unraidApi.keyFile to its absolute path and unraidApi.url to the HTTPS /graphql endpoint. List exact container names in targets.",
  ],
  docker: [
    "Docker Engine",
    "Run on the Linux Docker host. In targets, list exact container names. Set disk to the mounted path you want to monitor.",
  ],
  proxmox: [
    "Proxmox VE",
    "Run on the node that owns the guests. In targets, use vm:101 for VM 101 or ct:100 for container 100. Pair a Docker VM separately to see its apps.",
  ],
  truenas: [
    "TrueNAS Apps",
    "Run on the TrueNAS host with midclt available. In targets, use the exact installed app IDs shown by TrueNAS Apps.",
  ],
};

export function ServerHelpButton(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        aria-haspopup="dialog"
        className="max-sm:h-10 max-sm:px-2.5"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        <span className="hidden sm:inline-flex">
          <NavIcon name="skills" size={16} />
        </span>
        Help
      </Button>
      {/* A native modal keeps focus inside the guide and restores it to Help on close. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes the native dialog. */}
      <dialog
        ref={dialog}
        aria-labelledby={title}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        className="m-auto h-[min(38rem,90dvh)] w-[min(49rem,94vw)] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-[3px] open:flex open:flex-col max-sm:mb-0 max-sm:h-[92dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:pb-[var(--safe-bottom)] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 bg-linear-to-r from-[#0e2136] to-[#143755] px-4 py-3 text-white sm:px-6 sm:py-4">
          <h2 id={title} className="flex items-center gap-3 text-lg font-semibold">
            <span className="rounded-lg bg-teal-300/10 p-2 text-teal-200">
              <NavIcon name="skills" size={20} />
            </span>
            Server help
          </h2>
          <Button
            variant="ghost"
            className="text-white! hover:bg-white/15!"
            onClick={() => dialog.current?.close()}
          >
            Close
          </Button>
        </div>
        {open && <ServerInstructions {...props} />}
      </dialog>
    </>
  );
}

type Topic = {
  name: string;
  icon: IconName;
  guide?: string;
  steps: [string, ReactNode][];
};

// Keep these instructions in the app so they work before pairing and during outages.
// The guide only receives a connection type. It never reads credentials or changes settings.
export function ServerInstructions({ platform = "unraid", native }: Props) {
  const words = useThemeWords();
  const [method, setMethod] = useState<Connection>(native ? "api" : platform);
  const [index, setIndex] = useState(0);
  const api = method === "api";
  const topics: Topic[] = [
    {
      name: "Connect a server",
      icon: "servers",
      guide: api ? "unraid-api" : undefined,
      steps: [
        [
          "Create a read-only connector",
          <>
            Open{" "}
            <strong>
              {words.crew} → {words.captain} → Settings → Server management
            </strong>
            . Choose <strong>Connect a server</strong>, name it, select the platform and create the
            connector. Choose <strong>Copy private JSON</strong> before leaving.
          </>,
        ],
        [
          "Save the private files",
          <>
            Save the JSON as <code>connector.json</code> in a private directory. Keep changes off.
            Use the HTTPS address reachable from the connector or HTTP on 127.0.0.1. Keep the token
            out of chat. {methods[method][1]}
          </>,
        ],
        [
          "Verify the local report",
          <>
            Get <code>shipmate-host.sh</code>
            {api && (
              <>
                {" "}
                and <code>unraid-api.sh</code>
              </>
            )}{" "}
            from <code>deploy/hosts</code> in the matching Shipmate release. Review the scripts and
            put them beside the JSON. Run these commands in that directory.
            <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-950 p-3 text-xs leading-5 text-teal-100">{`chmod 600 connector.json shipmate-host.sh${api ? " unraid-api.sh" : ""}
bash ./shipmate-host.sh ./connector.json --check`}</pre>
          </>,
        ],
        [
          "Start and confirm",
          <>
            Compare the version and workload list with your server. Confirm <code>changes</code> is
            false, then run <code>bash ./shipmate-host.sh ./connector.json</code>. Leave it running.
            Once the server shows <strong>Online</strong>, grant <strong>Inspect only</strong> to
            one agent.
          </>,
        ],
      ],
    },
    {
      name: "Agent access",
      icon: "crew",
      steps: [
        [
          "Choose who can see the server",
          <>
            Go to <strong>{words.crew} → choose an agent → Settings → Server management</strong>.
            Each server starts <strong>Off</strong>. Choose <strong>Inspect only</strong> for status
            checks. In a one-on-one chat ask “Which workloads need attention? Make no changes.”
          </>,
        ],
        [
          "Protect important services",
          <>
            Open <strong>Servers → Access and notes</strong>. Add exact names under{" "}
            <strong>Protected workloads</strong> and save. This blocks changes across agents. Use
            notes for dependencies and operating tips. Keep credentials out of notes.
          </>,
        ],
        [
          "Review changes individually",
          <>
            Check backups first. Stop the connector, set <code>changes</code> to true, check the
            configuration and restart it. Native Unraid also needs Docker update permission. Choose{" "}
            <strong>Manage with approval</strong>. Verify the target, impact and official references
            before approving each chat change.
          </>,
        ],
        [
          "Revoke access",
          <>
            Set the agent to <strong>Off</strong>. Changing access resets its maintenance policy. To
            stop all agents, stop the connector and select{" "}
            <strong>Connector details → Disconnect for all agents</strong>. Work already underway
            may finish.
          </>,
        ],
      ],
    },
    {
      name: "Health and alerts",
      icon: "bell",
      guide: "server-management#monitoring-and-automatic-recovery",
      steps: [
        [
          "Read Server Doctor",
          <>
            Check <strong>Overview</strong> for findings and expand a workload. Use{" "}
            <strong>Copy diagnosis prompt</strong> in a chat with an authorized agent. Missing
            readings mean the condition is unknown.
          </>,
        ],
        [
          "Enable alerts",
          <>
            In the agent’s server settings, expand <strong>Maintenance policy</strong>. Select{" "}
            <strong>Monitor health and send alerts</strong> and save. Allow {words.watches}{" "}
            notifications on your device. Check <strong>History</strong> for alerts and recoveries.
          </>,
        ],
        [
          "Include troubleshooting steps",
          <>
            Select <strong>Investigate automatically</strong> to save evidence and advice using
            local rules. On a local Docker connector, optional <code>logAnalysis</code> reports
            symptom categories while raw logs stay on the host.
          </>,
        ],
        [
          "Keep automatic starts optional",
          <>
            Only use this for disposable workloads. Local Docker needs changes enabled, a private{" "}
            <code>backupDir</code> and exact names in both <code>targets</code> and{" "}
            <code>autoRestart</code>. With management access and monitoring on, select a name under{" "}
            <strong>Restart failed containers</strong> and confirm. This can start a failed
            container without asking again, at most once every six hours. Disable it before
            maintenance.
          </>,
        ],
      ],
    },
    {
      name: "Apps and updates",
      icon: "sandbox",
      guide: "app-planner",
      steps: [
        [
          "Check an installation",
          <>
            Choose an online Unraid or Docker host. Open <strong>App planner</strong> (Apps on
            mobile), select <strong>New install</strong> and try Podinfo. Choose a unique name and
            host port, then select <strong>Check installation</strong>.
          </>,
        ],
        [
          "Review the plan",
          <>
            Check official sources, image tag, port availability and storage paths. Enable{" "}
            <code>checkPorts</code> on a local connector for published Docker ports. Check other
            listeners on the host separately.
          </>,
        ],
        [
          "Install a supported Unraid template",
          <>
            Choose <strong>Download Unraid template</strong>. Review the XML and back up existing
            templates. Save it under <code>/boot/config/plugins/dockerMan/templates-user/</code>{" "}
            without overwriting files. In <strong>Docker → Add Container</strong>, select it and
            review settings before applying. Downloading alone changes nothing on the server.
          </>,
        ],
        [
          "Compare releases",
          <>
            Choose <strong>Updates</strong>, select a container and choose{" "}
            <strong>Review release</strong>. Verify the running version and migration steps.
            Template apps and databases need their own update and backup procedures.
          </>,
        ],
      ],
    },
    {
      name: "Backups and rollback",
      icon: "backup",
      guide: "server-recovery",
      steps: [
        [
          "Back up application data separately",
          <>
            Local Docker snapshots save container configuration and may include secrets. They
            exclude appdata, volumes and databases. Keep a tested backup of those files.
          </>,
        ],
        [
          "Enable private snapshots",
          <>
            On a local Docker or Unraid connector, stop the connector. Create a private directory
            with <code>mkdir -m 700 recovery</code> outside shared folders and container mounts. Set{" "}
            <code>backupDir</code> in the JSON to its absolute path. Run the local check, verify{" "}
            <code>backups</code> is true and restart the connector.
          </>,
        ],
        [
          "Review a recovery point",
          <>
            Expand the workload in <strong>Overview</strong>. Choose{" "}
            <strong>Copy recovery prompt</strong> if available. Paste it into an authorized agent’s
            chat. Check the proposed reversal and approve once. Only an eligible start, stop or
            stateless Shipmate image update can be reversed.
          </>,
        ],
        [
          "Test the service",
          <>
            Check the actual app and its data before making another change. If the result is
            uncertain, inspect the host directly before retrying.
          </>,
        ],
      ],
    },
    {
      name: "Troubleshooting",
      icon: "health",
      guide: "server-management#troubleshooting-and-rollback",
      steps: [
        [
          "Offline or awaiting connector",
          <>
            Confirm the process is running. Check the Shipmate address, certificate, file
            permissions and host clock. Run the local check in <strong>Connect a server</strong>. A
            report expires after 45 seconds.
          </>,
        ],
        [
          "Missing workloads or tools",
          <>
            Check exact names in <code>targets</code> and restart the connector after edits. Verify
            the agent’s access and use a normal one-on-one owner chat with a model that supports
            tools.
          </>,
        ],
        [
          "A plan is blocked",
          <>
            Check protected names and permissions on both sides. Enable{" "}
            <strong>Let agents read public web pages</strong> in Web search settings. If official
            guidance for the installed version is unavailable, stop and review the platform
            documentation.
          </>,
        ],
        [
          "Lost the connector token",
          <>
            Stop the connector, disconnect it for all agents and pair again. Store the replacement
            JSON privately. Revoke a compromised Unraid API key in Unraid too.
          </>,
        ],
      ],
    },
  ];
  const topic = topics[index];
  const [file, anchor] = (topic.guide ?? "server-management").split("#");
  return (
    <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
      <nav
        aria-label="Help topics"
        className="hidden w-56 shrink-0 space-y-1 overflow-y-auto bg-slate-50 p-3 sm:block dark:bg-slate-950/50"
      >
        {topics.map(({ name, icon }, i) => (
          <button
            key={name}
            type="button"
            aria-pressed={index === i}
            onClick={() => setIndex(i)}
            className={cx(
              "flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium",
              focusRing,
              index === i
                ? "bg-accent-100 text-accent-900 dark:bg-accent-900 dark:text-accent-100"
                : "hover:bg-slate-200 dark:hover:bg-slate-800",
            )}
          >
            <NavIcon name={icon} size={17} />
            {name}
          </button>
        ))}
      </nav>
      <SelectField
        className="shrink-0 border-b border-control p-4 sm:hidden"
        label="Help topic"
        value={index}
        onChange={(e) => setIndex(Number(e.target.value))}
      >
        {topics.map(({ name }, i) => (
          <option key={name} value={i}>
            {name}
          </option>
        ))}
      </SelectField>
      <section
        key={topic.name}
        aria-label={topic.name}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere] sm:p-6"
      >
        <h3 className="mb-4 hidden text-lg font-semibold sm:block">{topic.name}</h3>
        {index === 0 && (
          <SelectField
            label="Instructions for"
            value={method}
            onChange={(e) => setMethod(e.target.value as Connection)}
            className="mb-5"
          >
            {Object.entries(methods).map(([id, [name]]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </SelectField>
        )}
        <ol className="space-y-5">
          {topic.steps.map(([heading, body], i) => (
            <li key={heading} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-100 text-xs font-semibold text-accent-900 dark:bg-accent-900 dark:text-accent-100"
              >
                {i + 1}
              </span>
              <div className="min-w-0">
                <h4 className="font-semibold leading-6">{heading}</h4>
                <div className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300 [&_code]:text-[0.825rem] [&_strong]:font-semibold [&_strong]:text-slate-800 dark:[&_strong]:text-slate-100">
                  {body}
                </div>
              </div>
            </li>
          ))}
        </ol>
        <a
          className={cx(
            "mt-5 inline-flex rounded text-sm font-medium text-accent-700 underline underline-offset-4 dark:text-accent-300",
            focusRing,
          )}
          href={`https://github.com/Addison16/ShipMate/blob/main/docs/${file}.md${anchor ? `#${anchor}` : ""}`}
          target="_blank"
          rel="noreferrer"
        >
          Full guide on GitHub ↗
        </a>
      </section>
    </div>
  );
}

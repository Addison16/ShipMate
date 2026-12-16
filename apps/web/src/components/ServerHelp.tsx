import type { HostPlatform } from "@shipmate/core";
import { type ReactNode, useId, useRef, useState } from "react";
import { useThemeWords } from "../appearance.js";
import { type IconName, NavIcon } from "./icons.js";
import { workloadNoun } from "./ServerScope.js";
import { Button, cx, focusRing, SelectField } from "./ui.js";

type Connection = HostPlatform | "api";
type Props = { platform?: HostPlatform; native?: boolean };
const methods: Record<Connection, [string, string]> = {
  unraid: [
    "Unraid · On the host",
    "Use local Docker tools. In Unraid → Shares → Add Share, create shipmate-admin with SMB and NFS export off. Keep it outside container mappings. Use Terminal in the Unraid toolbar.",
  ],
  api: [
    "Unraid · Native API",
    "Use a trusted Linux machine. In Unraid → Settings → Management Access → API Keys, grant INFO and DOCKER read access to a dedicated key. The installer adds unraid-api.sh. Check the HTTPS destination before entering your key in the Linux terminal. Keep it out of Shipmate.",
  ],
  docker: [
    "Docker Engine",
    "Run on the Linux Docker host. Choose a container after setup starts or enter exact names. The wizard monitors the root filesystem.",
  ],
  proxmox: [
    "Proxmox VE",
    "Open Proxmox → Node → Shell on the node that owns the guests. Select guests by name or ID, such as vm:101 or ct:100. Pair a Docker VM separately to see its apps.",
  ],
  truenas: [
    "TrueNAS Apps",
    "Open the TrueNAS host shell with midclt access and a private, persistent home. Choose installed apps from the list.",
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
          "Open the connection wizard",
          <>
            Go to <strong>Servers → Connect a server</strong>. Choose your platform and name the
            server. When Shipmate runs on this host, enter the published web port. For a different
            machine, enter its direct HTTPS address.
          </>,
        ],
        [
          "Start with read-only access",
          <>
            Select <strong>Host status only</strong> for server health. To include workloads, choose{" "}
            <strong>Find {workloadNoun(method === "api" ? "unraid" : method)} automatically</strong>
            . You’ll pick from a list after running the command. Choose{" "}
            <strong>Get setup command</strong>.
            <span className="mt-2 block rounded-lg bg-amber-50 p-3 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
              {methods[method][1]}
            </span>
          </>,
        ],
        [
          "Run the connector on the host",
          <>
            Choose <strong>Copy setup command</strong>, paste in the host terminal and press Enter.
            Wait for <strong>One-time code (hidden)</strong>. Copy and paste the code there within
            ten minutes. <strong>Keep the terminal open.</strong> If you chose discovery, return to
            Shipmate to confirm the list. Finish the prompts in the terminal and save the restart
            command.
          </>,
        ],
        [
          "Check the first live report",
          <>
            Compare the version and workload names with your host. Grant{" "}
            <strong>Inspect only</strong> to one agent or finish with access off. The installer
            writes the private files for you.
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
            Check backups first. In the wizard, select{" "}
            <strong>Allow approved workload actions</strong> and confirm the names in the terminal.
            An existing read-only installation requires enabling <code>changes</code> locally and
            restarting it. Native Unraid also needs Docker update permission. Choose{" "}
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
      guide: "server-monitoring",
      steps: [
        [
          "Investigate with an agent",
          <>
            Open <strong>Monitoring → Investigate with AI</strong> on a live alert. Check the
            evidence and similar recoveries. Choose an agent with Inspect access. Review and send
            the draft. For any change, confirm the target, recovery plan and official instructions
            first.
          </>,
        ],
        [
          "Verify a repair",
          <>
            Watch <strong>Monitoring</strong> for pending checks. Open <strong>History</strong> for
            the result. A completed command alone cannot prove that the application works. Give an
            endpoint the exact workload name for an application check.
          </>,
        ],
        [
          "Add optional checks",
          <>
            Expand <strong>Set up sensors and an independent watchdog</strong> in Monitoring.
            Download both files and run the local check before starting uploads. Keep all
            credentials private. Use a separate device for the watchdog.
          </>,
        ],
        [
          "Read Server Doctor",
          <>
            Check <strong>Overview</strong> for findings and expand a workload. Use{" "}
            <strong>Copy diagnosis prompt</strong> in a chat with an authorized agent. Missing
            readings mean the condition is unknown.
          </>,
        ],
        [
          "Check containers and charts",
          <>
            The charts use recent connector reports. Expand a Docker workload to see owner controls.{" "}
            <strong>View logs</strong> requires on-demand logs on the local connector. Start, stop
            and restart require enabled changes and a separate review.
          </>,
        ],
        [
          "Review flagged issues and repairs",
          <>
            Click <strong>issues flagged</strong> to see the evidence and next steps. In{" "}
            <strong>History</strong>, filter by Unresolved, Cleared or Repairs. Choose a month or
            search for a workload. Open <strong>View timeline</strong> on an issue to see when it
            changed. Choose <strong>Add repair note</strong> there to link your work to that
            occurrence. Only a later report can clear an alert. <strong>Download log</strong> saves
            all matching pages. Reset filters first for the full log.
          </>,
        ],
        [
          "Discord alerts",
          <>
            Select <strong>Servers → Alerts</strong>. Add a webhook for a private Discord channel.
            Check Warning or Critical for each issue, then Cleared for any follow-ups you want.
            Choose Connector offline and Back online independently. Save your choices and send a
            test. Use <strong>Clear all → Pause alerts</strong> to keep the URL without sending
            alerts.
          </>,
        ],
        [
          "Enable agent alerts",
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
      name: "Files and links",
      icon: "document",
      guide: "server-management#share-a-file-temporarily",
      steps: [
        [
          "Choose a folder or single file",
          <>
            Open <strong>Servers → Files</strong>. Enter a folder label or filename, copy the
            container path and add one mapping per location. Choose <strong>Read Only</strong>. Keep
            private files, backups and connector keys outside it.
          </>,
        ],
        [
          "Share one file",
          <>
            Choose <strong>Share</strong>, set an expiry, then{" "}
            <strong>Create link → Copy link</strong>. Anyone with the link and network access can
            download it without signing in.
          </>,
        ],
        [
          "Stop sharing",
          <>
            Choose <strong>Active links → Revoke</strong>. Copies already downloaded stay with the
            recipient.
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
            Template apps and databases need their own update and backup procedures. In a direct
            chat, try “Check all monitored apps for updates. Separate verified releases from unknown
            versions. Make no changes.”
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
            permissions and host clock. A report expires after 45 seconds. From the private
            directory run
            <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-950 p-3 text-xs text-teal-100">
              bash ./shipmate-host.sh ./connector.json --check
            </pre>
          </>,
        ],
        [
          "Missing workloads or tools",
          <>
            Open <strong>Overview → Add workloads</strong>. With SSH connected, choose{" "}
            <strong>Find containers over SSH</strong>, check the names and choose{" "}
            <strong>Save selected workloads</strong>. Otherwise use{" "}
            <strong>Manual setup and connector updates</strong>. The 80-workload limit includes
            saved entries. Older local connectors could skip containers without a Docker health
            check. After upgrading Shipmate, choose <strong>Update the host connector</strong> and
            copy a fresh command. If the connector lists a missing name, check its spelling and
            whether the installer can inspect it. On Docker or Unraid with the local connector,
            replace NAME with the reported container and run
            <pre className="my-2 whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-3 text-xs text-teal-100">
              {"docker --context default container inspect --format '{{.Name}}' NAME"}
            </pre>
            Verify the agent’s access and use a normal one-on-one owner chat with a model that
            supports tools.
          </>,
        ],
        [
          "Optional SSH repairs on Unraid or Docker",
          <>
            Use the local connector. Update it in <strong>Overview → Add workloads</strong>, then
            open <strong>Access → SSH repairs</strong>. Paste the setup command in the host
            terminal. Check for <code>) # END SHIPMATE SSH</code> before pressing Enter. If only a{" "}
            <code>&gt;</code> prompt appears, press Ctrl+C and copy again. Review the restricted key
            before approving. Copy back only the final public host key. Return to Add workloads to
            find containers and choose <strong>Save selected workloads</strong>. Monitor only saves
            your selection in Shipmate. For existing Host terminal installs with actions enabled,
            update the connector once to use <strong>Add to connector</strong>. This applies
            existing action and log permissions to new names. Review agent grants after the next
            report. You can approve specific JSON fields under Access.
          </>,
        ],
        [
          "Live SSH checks and host commands",
          <>
            In <strong>Access → SSH repairs → SSH host access</strong>, wait for a fresh report.
            Choose Live checks for Docker names and disk health. For Bash, choose Host terminal. If
            workload actions are off, <strong>Copy combined setup command</strong> includes approved
            actions for every configured workload. Review the list and the privileges on the host as
            the original installer. Type <code>TERMINAL</code> once to save. After the next report,
            enable requests for your agent. If Host terminal is already enabled, skip straight to
            that agent. Root can change protected workloads and all server files. Review each
            request before approving.
          </>,
        ],
        [
          "Register containers from chat",
          <>
            Ask the managing agent to “Find every unmonitored Docker container and show me the list
            for approval.” With automatic checks enabled, choose monitoring for read-only coverage.
            Adding names to the connector also requires terminal permission and extends existing
            access. Review the next report and agent grants.
          </>,
        ],
        [
          "Approve a longer script",
          <>
            Update the host connector once in{" "}
            <strong>Overview → Add workloads → Manual setup and connector updates</strong>. In a
            direct owner chat, review the full Bash script, login, impact and any supplied input.
            Never include secrets. Each run needs a separate approval. If the result is uncertain,
            check the host before trying again.
          </>,
        ],
        [
          "Change a proxy destination",
          <>
            With Host terminal enabled, sign in at{" "}
            <strong>Access → SSH repairs → Nginx Proxy Manager</strong>. Enter the admin URL and
            login there. Keep credentials out of chat. Ask the managing agent to change the default
            destination for one domain to a private IPv4 address. Check both addresses, the port and
            SSL, then choose <strong>Allow once</strong>. After a read-only investigation you can
            request a repair in the same owner chat.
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

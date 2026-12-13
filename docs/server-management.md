# Server management

Use one agent to investigate a stopped container, propose a documented fix and wait for your approval. **All agents start off**, including the Assistant. You can try inspection without enabling changes anywhere.

A small [Bash connector](../deploy/hosts/shipmate-host.sh) runs on the managed Linux host or, for [native Unraid API mode](unraid-api.md), on a separate trusted Linux machine. It makes outbound requests to Shipmate. You don't need to open a new inbound port, give your agent an SSH login, mount a server folder into Shipmate or expose the Docker socket. Keep the connector and its credentials outside every agent's workspace.

**Start on a test workload.** The connector has been tested with simulated platform commands and API responses. Verify the detected version and data against your own admin console. Have a working backup and a separate way into the host before allowing changes. Don't target Shipmate itself, its database, your reverse proxy or anything you need to recover access.

## Connect with the wizard

Sign in as the **owner** over HTTPS or a trusted loopback connection. Open **Servers → Connect a server**. You can also start from **Agents → select an agent → Settings → Server management**. The wizard installs a matching connector and creates its private settings. No configuration editor is needed.

![Unraid selected in the connection wizard with local web port 3000](images/servers-wizard.png)

### Shipmate runs on this Unraid server

1. **Server.** Choose **Unraid → On Unraid · Local Docker tools**. Give it a unique name such as `tower`. Choose **On this Unraid server**. In Unraid, open **Docker → Shipmate → Edit** and find the host port mapped to container port 3000. If the mapping is `8100 → 3000`, enter **8100**. The connector uses `http://127.0.0.1:8100` from the host. Keep using your usual address in the browser.
2. **Access.** Copy one exact test container name from the Docker tab, or leave the list blank to monitor just the server. Keep **Read status only** for the first test. Select **Get setup command**.
3. **Private storage.** In Unraid, open [Shares → Add Share](https://docs.unraid.net/unraid-os/using-unraid-to/manage-storage/shares/). Create `shipmate-admin` once. Leave SMB and NFS export off. Verify that no other user, app, container or agent can write there, including through a mapping of its parent directory. Never mount this share into Shipmate. The wizard creates a new private subdirectory and leaves existing installations alone.
4. **Install.** Open [Terminal](https://docs.unraid.net/unraid-os/system-administration/advanced-tools/command-line-interface/) from the top of the Unraid web interface. The Shipmate container console cannot perform this step. Select **Review installer** to inspect the release scripts. Select **Copy setup command**, paste into the host terminal and press Enter. Wait for **One-time code (hidden)** before pasting the code. Press Enter and follow the prompts. Keep the wizard open. Only confirm the share if it is private.
5. **Verify.** Wait for the live version and workload list, then compare both with Unraid. Save **Copy restart command** for the next reboot. Finish with all agents off or select **Inspect only** for the displayed agent. [Check what it can see](#3-verify-isolation-before-allowing-changes) before granting wider access.

[See the mobile wizard](images/servers-wizard-mobile.png). If you already know you need start, stop or restart, select **Allow approved workload actions** at step 2 with a test container. Confirm the exact workload list on the host. This still requires [an agent grant and individual approval](#4-allow-one-reviewed-change). The wizard leaves image launches, diagnostics, backups and automatic restarts disabled.

### Other configurations

| Installation | What to choose |
| --- | --- |
| Shipmate on another machine, including inside a VM or guest | Choose **On another machine or behind HTTPS** and enter a direct trusted Shipmate HTTPS address reachable from the connector. A proxy must forward the Authorization header for `/api/host-connector/` without logging it or redirecting the request. |
| [Native Unraid API](unraid-api.md) | Choose **Native Unraid API**. Enter the Unraid HTTPS address separately. Run the command on a trusted Linux relay and check the displayed destination before entering the dedicated API key at its separate hidden prompt. |
| Docker Engine, Proxmox VE or TrueNAS Apps | Run on the Linux Docker host, Proxmox node or TrueNAS shell, respectively. Use a private, persistent home directory that supports Unix file permissions. Enter the exact names or IDs in the platform table below. |

The installer needs the [host prerequisites](#2-set-up-the-host-read-only), `mktemp`, `realpath`, `flock` and `nohup`. The copied command checks the downloaded installer against a SHA-256 digest supplied by your trusted Shipmate session. The code expires in 10 minutes, is tied to that session and can activate only one connector. The host validates the local version and selected workloads before redeeming the code. The long-lived credential goes directly into the private file. Clear the clipboard when finished. Keep keys, codes and private files out of chat.

**After a reboot**, run the printed restart command once storage and platform services are available. For unattended startup, use your platform’s supported service runner with the absolute path to `start.sh` under the same account. The installer starts a background process and makes no boot-time changes. Its directory is `.shipmate-NAME-ID` under the Unraid share or the connector user’s home directory on other platforms. ID is the first eight characters of the pairing ID. Before stopping the process, verify its PID and command on the host. Stop the connector before deleting its files or disconnecting it in Shipmate.

**Stuck on Install?** Check the published port, HTTPS certificate and local CLI permissions. A checksum failure can indicate a proxy login page or a changed Shipmate release. Never skip verification. If a name is wrong, use **Back to settings** and get a new command and code. If the code was already claimed, check the private `connector.log` and restart command before pairing again. Setup codes become invalid after a server restart, logout or expiry.

## Servers dashboard

Open **Servers** as the owner. Select **Help** at the top of the dashboard or beside **Server management** in an agent’s settings. The [in-app guide](images/servers-help.png) includes setup steps for each connection method, permissions, alerts, app planning, recovery and troubleshooting. On a phone, use **Help topic** to switch sections. Closing Help leaves the setup form intact.

Pick a server to see what is running, when it last reported and what needs attention. The screenshots show simulated workloads in [desktop light mode](images/servers-desktop.png) and [mobile dark mode](images/servers-mobile.png).

![Servers dashboard showing an Unraid array and a container that ran out of memory](images/servers-desktop.png)

| View | What to do |
| --- | --- |
| **Overview** | Expand a workload to inspect its state and recovery options. Server Doctor explains warning signs and suggests the next check. |
| **App planner** (Apps on mobile) | [Plan an installation or review a release](app-planner.md). Check required ports, appdata, version changes and first-party references. |
| **History** | Check the last 40 recorded events for this host, including alerts, changes and recovery attempts. |
| **Access and notes** (Access on mobile) | Review agent grants, protect workloads and save up to 2,000 characters of operating notes. |

**Protect critical workloads first.** Add their exact names under **Protected workloads** and save. For example, protect your reverse proxy, database, Shipmate and Home Assistant. Protection blocks Shipmate changes by every agent and removes matching automatic restart grants. Removing protection does not restore those grants. New pairings prefill `shipmate` and `ShipMate`. Check the actual names, especially on existing pairings.

Use notes for facts such as “Plex needs the media share mounted before starting.” An enabled agent can read these notes and the eight latest events when checking status. Keep secrets out of notes. Use protected names and connector permissions to enforce restrictions.

## What can I delegate?

| Choose this platform | Put in `targets` | Changes available with approval |
| --- | --- | --- |
| Unraid on the host | Exact Docker container names, such as `media-test` | Start, stop, restart, launch a restricted standalone container, optionally capture host diagnostics |
| [Unraid via API](unraid-api.md) | Exact primary Docker names | Start and stop. Restart requires Unraid API 4.36.0 or newer. |
| Docker Engine on another Linux host | Exact container names | Start, stop, restart, restricted launch |
| Proxmox VE | `vm:101` for a VM or `ct:100` for an LXC guest on this node | Start or request a graceful shutdown with the native guest tool |
| TrueNAS Apps | Exact installed app IDs | Start, stop, redeploy with the native Apps API |

On Unraid and Docker Engine, the local Docker connector also supports [private configuration snapshots, rollback and updates](server-recovery.md) for eligible operations. A separately enabled [maintenance policy](#monitoring-and-automatic-recovery) can start a failed container. All chat changes require approval.

Depending on the connector, an enabled agent can inspect version, uptime, one-minute load, available and total memory, disk use for one path and selected workload states. For Docker this includes health (if configured), restart count, exit code and the out-of-memory flag. On Unraid the connector also reads [array state and disk counts](https://github.com/unraid/api/blob/c3cd86c6d0b8520bafd824245f1ef31dec681efd/api/src/core/types/states/var.ts) when available. Missing data means **unknown**. Check the Unraid Main tab before acting on any storage warning.

The connector has no general shell or file editor. It cannot change arrays, pools, shares, host networking, credentials, OS packages or templates, delete workloads, reboot a server or send raw container logs to Shipmate. For a Docker VM running on Proxmox, pair the **VM** separately as Docker Engine to manage its containers. Use the native option on each appliance. Other operating systems and hypervisors need their own adapters.

## 1. Pair one server

**Manual alternative for existing runners.** Skip steps 1 and 2 if you completed the wizard.

1. Open **Servers → Connect a server**. Set the name, platform and address as in the wizard. Select **Continue**, enter the workloads and keep **Read status only**.
2. Expand **Advanced · Manual installation**, then select **Create connector → Copy private JSON**. This option creates a permanent pairing immediately. Save its only token copy privately on the host before closing the dialog. If lost or exposed, disconnect and pair again.

## 2. Set up the host read-only

**If you selected Native Unraid API**, follow [the API setup](unraid-api.md#pair-the-connector) for this step. Return to step 3 once you have verified the report.

**Upgrading an existing connector?** Stop the process, keep your private JSON and replace the connector script with the one from your new Shipmate build. Run the local check below before restarting. Existing grants remain in place. Optional features start off. Keep the previous script and its matching JSON together in case you roll back Shipmate.

Use a trusted local terminal. The host needs Bash, jq, curl, GNU-style `timeout`, `stat`, `sha256sum`, `df`, standard Linux text utilities and the relevant native tools. For Unraid use the host Docker CLI and optionally `diagnostics`. Proxmox uses `pveversion`, `qm` and `pct`. TrueNAS uses `midclt` with the job-based Apps methods. Run under a trusted account with the minimum necessary permissions. Docker access is highly privileged even when Shipmate is configured for inspection. If your appliance lacks a prerequisite, stop and check vendor support before changing the base OS.

Choose a **new, private directory** on a persistent filesystem that enforces Unix permissions. On Unraid use a dedicated, non-exported share outside appdata, project paths and container mappings. Avoid the flash drive for the token. Verify no other user or container can write to the directory or its parents. The example assumes you already set up a private share named `shipmate-admin`. Adjust it for your host.

```bash
umask 077
cd /mnt/user/shipmate-admin || exit 1
mkdir -m 700 tower && cd tower || exit 1
nano connector.json
```

Paste the private JSON using your local editor. Keep the generated token and platform. Edit the other fields to match your host. For example, if Shipmate runs on this Unraid host and publishes its UI on port 3000, a read-only configuration looks like this.

```json
{
  "url": "http://127.0.0.1:3000",
  "token": "KEEP-THE-GENERATED-TOKEN-HERE",
  "platform": "unraid",
  "changes": false,
  "targets": ["media-test"],
  "images": [],
  "diagnostics": false,
  "disk": "/mnt/user"
}
```

- **url** is the Shipmate origin as reached **from this host**. Use the actual published port. For another host use a direct HTTPS origin such as `https://shipmate.example.com` with a trusted certificate. Only `127.0.0.1` permits plain HTTP. Paths, redirects and insecure TLS are unsupported. A reverse proxy must forward the Authorization header privately to `/api/host-connector/poll`.
- **targets** lists up to 80 existing workload names. Start with a single expendable workload. No wildcard. An empty list is fine for host monitoring. **disk** selects a mounted directory for a single percentage from `df`. It grants no browsing or write access.
- On local Docker and Unraid connectors, optional `"logAnalysis": true` checks recent local logs of up to eight stopped, unhealthy or memory-killed containers per report. The connector checks at most 80 lines from the last ten minutes, capped at 64 KiB per container. It reports categories such as permission denied or port in use. A match can refer to an earlier failure. Optional `"checkPorts": true` includes a list of published Docker ports for conflict checks. It does not check every listener.
- Leave **changes**, **images** and **diagnostics** as shown. Save the file, clear your clipboard and choose **Done** in Shipmate.

Download [shipmate-host.sh](../deploy/hosts/shipmate-host.sh) from the **same tag or commit** as your Shipmate build. Review it and transfer it into this directory. Never pipe a network download directly into a privileged shell. Run the following from that directory.

```bash
chmod 600 connector.json shipmate-host.sh
bash ./shipmate-host.sh ./connector.json --check
```

`--check` only prints a local report. Confirm the exact platform, OS or engine version, expected workload names, disk usage and **changes false**. It can print workload identifiers, so keep the output private. Compare with the actual admin console. If anything is missing or wrong, stop here.

```bash
bash ./shipmate-host.sh ./connector.json --once
bash ./shipmate-host.sh ./connector.json
```

The first command sends a report. **Once changes are enabled, even `--once` can pick up approved work.** The second runs in the foreground and polls about every ten seconds. Leave it running while testing. Stop with Ctrl+C. For unattended use, configure your host's supported service runner to start exactly one copy of the second command after storage and the platform services are available. Use absolute paths, a trusted PATH and the same file owner. Do not put the token in a startup command. Restart the connector after editing the JSON.

## 3. Verify isolation before allowing changes

1. Wait for **Online** in the agent's settings. Open **Connector details** and check the workload list. Select **Inspect only**. All other agents stay **Off** for this server.
2. In a normal one-on-one web chat with that agent, ask *“Check tower. Which containers look unhealthy? Report disk use, array warnings and possible causes. Don't change anything.”*
3. Confirm the answer against your dashboard. Check a second agent's settings to verify it is **Off**. The tools are unavailable in delegated tasks, routines, groups, disappearing private chats, project chats and messaging integrations. Use an engine that supports Shipmate tools.
4. If inspection is all you need, leave the connector read-only. The owner can still see the reports in settings even with every agent off.

## 4. Allow one reviewed change

1. Check your backup, a maintenance window and the recovery steps for this workload. If the wizard already enabled workload actions, verify the reported settings. For a read-only installation, stop the connector, set `"changes": true` in the private JSON, run `--check` again and restart it. Keep **Let agents read public web pages** enabled in Shipmate's Web search settings. Shipmate needs outbound HTTPS to the official documentation.
2. Set **Manage with approval** on the one agent and server you want. This is independent of Full access, tool permissions and MCP. Never give an agent separate admin credentials, host mounts or management tools that could bypass this boundary.
3. Ask *“Investigate media-test on tower. If restarting is appropriate, show the evidence for my installed version and request approval. Verify the result.”*
4. Read the card in the signed-in app. Check the agent, server, version, precise target, operation, impact, reason and official sources. Open the links. **Decline your first test** and confirm nothing happened. For a real change ask again, check the fresh plan and approve once. Each chat request to change a server needs its own approval.
5. Confirm the result in Shipmate and in the native dashboard. Check the actual service too. A successful command alone cannot establish that an app is healthy. Review the audit log for agent access and change outcomes.

## Monitoring and automatic recovery

Start with alerts. In **Agents → select the agent → Settings → Server management**, find the server, grant **Inspect only**, and expand **Maintenance policy**.

1. Select **Monitor health and send alerts**. For more context, select **Investigate automatically**. Select **Save policy**. Changing the agent's access resets this policy, so review it after changing grants.
2. Check **Servers → History**. Shipmate records new warnings, escalations and recoveries. If you use push notifications, allow routine notifications on that device. Alerts respect quiet hours. Open the dashboard for details.
3. To test without disrupting a service, pause only a read-only test connector for over a minute. Verify an offline alert. Resume the connector and check for a recovery. Monitoring needs Shipmate itself to be running.

Server Doctor uses local rules. It can flag sustained memory or CPU pressure, high load, storage use at 85% and 95%, Unraid disk warnings, memory kills, nonzero exits, failed health checks and rising restart counts. Automatic investigation adds evidence and suggested checks to the event without calling a model. For a deeper review, ask your enabled agent in a normal one-on-one owner chat *“Check tower's recent alerts and our notes. What should I verify before starting media-test?”*

### Optional automatic start after a failure

This is the only background change. **Leave it off for critical services.** It needs the local Docker connector on Unraid or Linux. It cannot install, update, roll back, delete, or stop a running container.

1. Use a test container listed in `targets`. Set up [private snapshots](server-recovery.md#enable-private-snapshots) and confirm the directory is private. Stop the connector, set `"changes": true` and add `"autoRestart": ["media-test"]` alongside `backupDir` in the private JSON. Use exact names, up to 20. Recheck locally and restart the connector.
2. Leave web page reading enabled for official guidance. Grant **Manage with approval** to one trusted agent. Expand its policy, enable monitoring, select **media-test** under **Restart failed containers**, save and confirm. Only one agent can hold this permission for a given target.
3. Check **History** and the actual service after any attempt. To revoke automatic starts, deselect the name and save. Remove the local permission too when retiring the policy. For urgent intervention, stop the connector. An operation already picked up may finish.

Shipmate must see the same running container exit with code 1–127 and no recorded memory kill. It must stay down across three reports spanning at least 20 seconds. Clean exits, already stopped containers, gaps in reporting and critical host findings prevent an automatic start. The owner, agent grant, version, documentation, target identity and exit details are checked before dispatch. The connector then verifies the request locally. There is at most one automatic attempt per name and pairing every six hours. A new running observation is required for another attempt.

**Disable automatic starts before external maintenance.** An application stopped outside Shipmate can return a nonzero code that looks like a crash. A running container that fails a health check gets flagged for review.

## Launching a new Docker container

Use the [App planner](app-planner.md) for a documented review, a downloadable Unraid template or an update comparison. Unraid template installation is manual. For an isolated test, follow the steps below.

On Unraid and Docker Engine, add an exact, reviewed Docker Hub image to `images` on the host. Use a trusted publisher and preferably an immutable `namespace/image@sha256:…` digest verified with the publisher. Explicit tags other than `latest` are supported but can move. Review the image's documentation, default entrypoint, data storage and network requirements first. Restart the connector and confirm the entry under **Connector details**.

Ask *“On tower, launch the allowed image as sm-preview. Use its documented TCP port and publish only on 127.0.0.1:18080. Explain the impact before asking for approval.”*

- Launch uses a new `sm-` name, the image defaults, a maximum of one published loopback TCP port (host port 1024–65535), no host mounts, no supplied secrets, no custom command, no added capabilities and no automatic restart. It drops all capabilities, sets no-new-privileges and requests limits of one CPU, 512 MiB and 256 PIDs. Some images will fail under these limits. Network egress is still possible. An image may create anonymous volumes or consume disk space.
- Containers launched by this pairing have a connector-specific label. They become visible to agents granted this server and eligible for approved lifecycle changes. Removing an image from `images` blocks new launches of it. To retire access to previously launched containers, disconnect and re-pair with an explicit list of targets.
- This creates a **standalone Docker container**. It doesn't install an Unraid Community App, save an Unraid template or configure persistent appdata. For an app that needs these features, use the [Unraid Docker guide](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/managing-and-customizing-containers/) to install it manually, then allow its exact container name. Keep real databases and other stateful apps out of the launch test.

## Capturing Unraid diagnostics

Enable `"diagnostics": true` separately with changes enabled. Check flash free space first. Ask *“Capture diagnostics on tower for local review.”* An approved request runs the [Unraid diagnostics command](https://docs.unraid.net/unraid-os/troubleshooting/diagnostics/capture-diagnostics-and-logs/). The archive stays under `/boot/logs`. Review its contents for sensitive information before sharing anything.

## How the documentation check works

Shipmate chooses the official sources from the detected version and requested action. The model cannot substitute a URL. A plan includes matched excerpts and links. A match verifies that a reference is available and contains the expected text. It cannot prove a particular repair is appropriate for your configuration.

| Platform | Evidence required for each plan |
| --- | --- |
| Unraid | [Release notes](https://docs.unraid.net/unraid-os/release-notes/7.2.3/) for the **exact installed version** (7.2.3 is an example) plus the matching command in the current Unraid container or diagnostics guide. Launch also checks the [Docker run reference](https://docs.docker.com/reference/cli/docker/container/run/). Native connections also check the [API guide](https://docs.unraid.net/API/how-to-use-the-api/). Snapshot and replacement actions check the relevant Docker commands. Unraid's operational guides are shared across releases. |
| Linux Docker Engine | Exact engine version in its [major-series release notes](https://docs.docker.com/engine/release-notes/28/) and the corresponding CLI reference. |
| Proxmox VE | [Admin guide listing](https://www.proxmox.com/en/downloads/proxmox-virtual-environment/documentation/proxmox-ve-admin-guide-for-9-x) for the installed major series and a successful help check for that verb on the installed `qm` or `pct`. |
| TrueNAS Apps | [Job-based API method](https://api.truenas.com/v25.10/api_methods_app.start.html) for the installed major.minor series and action. |

Missing guidance, changed document locations, unsupported version formats and failed downloads block changes. Never switch an appliance to the generic Docker setting to work around a failed check. A plan lasts at most five minutes within one chat turn. The connector checks the policy, version and applicable workload identity and state again before acting. Identity is the Docker ID, a Proxmox configuration fingerprint or a TrueNAS app ID, version and state fingerprint. Avoid simultaneous manual edits, particularly guest or app replacement.

## Troubleshooting and rollback

- **Offline or no targets** — A report expires after 45 seconds. Verify the connector is running, clocks agree, file ownership and permissions are correct, the disk is mounted, CLI tools work locally and the origin and port are reachable. Check exact names and native IDs. An invalid token requires re-pairing.
- **Changes blocked** — Check both permission switches, source availability, platform version, online status and target state. Inspect again after a host upgrade. Never substitute the latest release notes for a missing version.
- **Timeout, failed or unknown** — Check the host before doing anything else. Shipmate sends an approved job at most once and waits up to 150 seconds or up to six minutes for updates and rollbacks. A command or native job may still have run. Inspect the workload and native task log. Don't automatically retry.
- **Undo** — Check the [recovery guide](server-recovery.md#test-the-recovery-path) for eligible actions. Reverse a start or stop only if appropriate, with a new approval. A restart, shutdown or redeploy can interrupt users and has no automatic rollback. Restore state from your app backup if needed. For a test launch, stop it and use your native container manager to remove only that verified test container. Check its volumes separately. Remove obsolete diagnostics locally after review.
- **Revoke** — Set the agent to **Off**. For an emergency stop the connector, then choose **Connector details → Disconnect for all agents** to invalidate the token. Already picked-up work may finish. Remove the startup entry and private JSON when decommissioning. After restoring a Shipmate database backup, review restored grants and rotate tokens before restarting connectors.

Treat Shipmate as a trusted administrator when host changes are enabled. The connector enforces its local scope, while Shipmate enforces approvals, maintenance policies and source checks. Protect the app, owner login, proxy, connector files and backups accordingly. Live reports are held in memory. Configuration, operating notes, recent history and automatic attempt times persist in the Shipmate database. Tool results and source excerpts can reach the selected model provider and chat history. Audit records include decisions and change details. Avoid sharing administrative chats.

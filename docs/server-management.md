# Server management

Open **Servers → Connect a server** as the owner. Keep Shipmate installed where it is. A [connector](../deploy/hosts/shipmate-host.sh) on your host or relay calls Shipmate. **All agents start off**, including the Assistant.

[Add workloads and view logs](#server-charts-and-container-controls) · [SSH repairs](#optional-ssh-repairs) · [Discord alerts](#discord-alerts) · [Temporary file links](#share-a-file-temporarily)

## Connect with the wizard

> [!TIP]
> **Want just the server’s health?** Choose **Host status only → Get setup command**. No names needed.
>
> **Want workloads too?** Choose **Find containers automatically**, **Find guests automatically** or **Find apps automatically**. The checklist appears **after** you run the command.

Use the copy button on each code block. Paste into Bash on the machine shown below.

| Your server | Where to paste | Open the steps |
| --- | --- | --- |
| Unraid with Docker | **>_** in the top toolbar | [Unraid on the host](#shipmate-runs-on-this-unraid-server) |
| Unraid through its API | Trusted Linux machine with HTTPS access to Unraid | [Native API relay](unraid-api.md#guided-installation) |
| Docker on Linux or inside a VM | Machine running Docker Engine | [Linux Docker](#linux-docker-engine) |
| Proxmox VMs and LXC guests | **Node → Shell** on the node that owns them | [Proxmox VE](#proxmox-ve) |
| TrueNAS Apps | **System → Shell** on TrueNAS | [TrueNAS Apps](#truenas-apps) |

[Folders and permissions](#folders-and-permissions) · [Test the address](#check-the-route-to-shipmate) · [Finish setup](#finish-setup) · [After a reboot](#after-a-reboot) · [Troubleshoot](#troubleshooting-and-rollback)

### Shipmate runs on this Unraid server

#### 1. Find the Shipmate host port

**In Unraid**, open [Terminal **>_**](https://docs.unraid.net/unraid-os/system-administration/advanced-tools/command-line-interface/) in the top toolbar. The Docker container’s **Console** is the wrong place. Paste this block.

```bash
(
  test -r /etc/unraid-version || { echo 'Open >_ at the top of Unraid.'; exit 1; }
  cat /etc/unraid-version
  docker --context default ps -a --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
)
```

Find the **Shipmate** row. Read the number **before the arrow** under **PORTS**. For `0.0.0.0:8100->3000/tcp`, enter **8100**.

#### 2. Create a private share

In [Shares → Add Share](https://docs.unraid.net/unraid-os/using-unraid-to/manage-storage/shares/), paste this name. If it exists, check its settings.

```text
shipmate-admin
```

> [!IMPORTANT]
> Set **SMB Export → No** and **NFS Export → No**. Leave this share out of appdata, container mappings and agent workspaces. It holds the connector’s private token.
>
> Check [which folders containers can reach](#folders-and-permissions). If a container can see `/mnt/user` or the share, resolve that access first or use the [API relay](unraid-api.md#guided-installation).

<details>
<summary>Check the share path in Unraid Terminal</summary>

```bash
(
  dir=/mnt/user/shipmate-admin
  if test -d "$dir" && test -w "$dir" && test ! -L "$dir"; then
    echo 'Directory found. Check exports and Docker mappings before confirming.'
  else
    echo 'Check that storage is mounted and shipmate-admin is a writable directory, not a symlink.'
  fi
)
```

This only checks the path. Verify exports in **Shares**.

</details>

#### 3. Fill in the wizard

**In Shipmate**, sign in as the owner over HTTPS or trusted loopback. Open **Servers → Connect a server**.

| Field | Choose or enter |
| --- | --- |
| Platform / connection method | **Unraid** → **On Unraid · Local Docker tools** |
| Server name | An unused lowercase name such as `tower` |
| Where does Shipmate run? | **On this Unraid server** |
| Shipmate host port | Your number from step 1. The template defaults to `3000`. |

Choose **Continue**, then [finish setup](#finish-setup). If Shipmate runs elsewhere, choose [the HTTPS route](#check-the-route-to-shipmate) in place of the local port.

<details>
<summary>Show the Unraid wizard on desktop and mobile</summary>

![Unraid with the default host port](images/servers-wizard.png)

[Phone layout](images/servers-wizard-mobile.png) · [Where to paste](images/servers-install.png) · [Container checklist](images/servers-checklist.png)

</details>

### Finish setup

Open **Servers → Connect a server** or **Agents → choose one agent → Settings → Server management → Connect a server**. After the server and address, choose **Continue**.

#### Choose what to monitor

| On the Access screen | What happens |
| --- | --- |
| **Host status only** (default) | Read host health. Skip container names and workload actions. |
| **Find containers automatically** | On Unraid or Linux Docker, the connector sends a one-time list of running and stopped container names for you to choose from. |
| **Find guests automatically** | Choose Proxmox VMs and LXC containers by name or ID on this node. |
| **Find apps automatically** | Choose installed TrueNAS apps by ID. |
| **Enter container names** | [Copy exact names](#copy-container-names) to skip sending a list of all containers. |
| **Enter guest IDs** or **Enter app IDs** | Paste the first column from the [Proxmox](#proxmox-ve) or [TrueNAS](#truenas-apps) command. |

For your first test, keep **Read status only** where shown. **[Allow on-demand Docker logs](#server-charts-and-container-controls)** is a separate option for local Unraid and Linux Docker. Leave it off until you need it.

> [!NOTE]
> **Still seeing “Container names (optional)” in v0.6.7?** Use an unused server name and **Read status only**. Leave names blank for host health, or [copy the names](#copy-container-names). That version has no checklist. Approved workload actions require at least one name.

#### Run the command and return to Shipmate

1. **Shipmate** → **Get setup command**. Choose **Review installer**, then **Copy setup command**. Keep this window open.
2. **Host terminal** → Paste the command and press **Enter**. It checks the installer against the copy on your Shipmate server.
3. **Wait for `One-time code (hidden)`** → Choose **Copy one-time code** in Shipmate. Paste it at that prompt and press **Enter**. Nothing appears while you paste. On Unraid, type `yes` only after checking share privacy. The [API relay](unraid-api.md#guided-installation) asks for its key separately.
4. **Using discovery?** Leave the terminal open. Return to the checklist in Shipmate. Check a few names or IDs or **Select all**, then **Confirm selection**. For read-only setup you can also **Continue with host status only**.
5. **Back in the terminal**, check the names. If you enabled logs, type `logs` only at the log prompt. If you enabled changes, review the listed workloads before typing `allow`.
6. **Look for Online** → Compare the version and names with the host dashboard. **Save the restart command** for the next reboot. Finish with access off or choose **Inspect only** for one agent.

> [!IMPORTANT]
> **Finish within 10 minutes.** The command comes from your own wizard. Paste the code only at the hidden prompt. Keep it out of chat and shell history. If it expires, choose **Back to settings** and request a new command and code.

<details>
<summary>What does discovery share? What happens when I add workloads later?</summary>

Discovery runs once. The installer sends Docker names, Proxmox guest IDs with optional display names, or TrueNAS app IDs. Only the owner session that started setup can see the checklist. Shipmate discards the list after selection or expiry. The connector saves only confirmed names or IDs. Agents remain off.

The checklist supports up to 1,000 eligible entries and selections of up to 80. **Select all** appears when the whole list fits. For larger inventories, choose manual entry.

New workloads stay outside the list. To add more later, open **Overview → [Add workloads](#server-charts-and-container-controls)**. Containers [launched by this pairing](#launching-a-new-docker-container) are tracked separately.

</details>

**Test in a one-on-one web chat** with the agent you allowed to inspect.

```text
Which servers and workloads can you actually see? Report the detected version, last report time and any unhealthy workloads. Flag missing data. Make no changes.
```

**Still offline?** [Check the address and tools](#check-the-route-to-shipmate).

> [!WARNING]
> **Before enabling changes**, test on a disposable workload. These paths were tested with simulated commands and API responses. Verify results on your own host. Keep backups and another way into the server. Leave out Shipmate, its database, your proxy and anything needed for recovery.
>
> To try changes, choose **Allow approved workload actions** and confirm the selected names in the terminal. [Enable an agent separately](#4-allow-one-reviewed-change) for chat requests. Launches, diagnostics, backups and automatic starts stay off.

### Folders and permissions

**No extra mount in the Shipmate container is needed for server management.** The [connector](../deploy/hosts/shipmate-host.sh) uses local tools or an API key on its own machine. It needs no inbound connector port, SSH password or agent shell access.

| Location or permission | Who needs it | What to do |
| --- | --- | --- |
| `/mnt/user/appdata/shipmate` → `/data` | Shipmate app on Unraid | Keep the existing Data mapping. This holds chats, settings and the bundled database. |
| `/mnt/user/shipmate-admin` | Unraid host connector only | Keep private. The installer creates a mode-700 folder here and stores its token in a mode-600 file. |
| `/mnt/user` | Unraid host connector | Reads disk usage on the host. No Docker path mapping for this is required. |
| `$HOME/.shipmate-NAME-ID` | Linux, Proxmox, TrueNAS or API relay account | Use a private, persistent home with Unix permissions. The installer creates this folder. Keep it outside application datasets and shared folders. |
| Docker CLI on Unraid or Linux | Trusted connector account | Needs access to the local default engine. [Docker daemon access is powerful](https://docs.docker.com/engine/security/) even with a read-only Shipmate policy. |
| `/var/run/docker.sock` inside Shipmate | Optional local Shipyard sandboxes and one-click updates | Omit for a connector-only setup. Existing users should check those features before removing it. |
| Workload data, media, flash drive and host root | No mapping for server checks | Select names or IDs in the wizard. Do not add broad mounts, use privileged mode or loosen file permissions to make pairing work. |
| Agent access | Only the agent you select | **Inspect only** reads reports. **Manage with approval** also needs local permission and individual approval for each chat change. |

**Check a container’s folder access.** In Unraid Terminal or on the Linux Docker host, paste the block below. At the prompt, enter a container name or press **Enter** for `Shipmate`. The command prints [mount mappings](https://docs.docker.com/reference/cli/docker/inspect/) without environment variables.

```bash
(
  printf 'Shipmate container name [Shipmate]  '
  IFS= read -r name || exit 1
  docker --context default container inspect \
    --format '{{range .Mounts}}{{println .Source "->" .Destination}}{{end}}' \
    -- "${name:-Shipmate}"
)
```

Read each line as **host folder → container folder**, for example `/mnt/user/appdata/shipmate -> /data`. Repeat for other containers. Look for broad mappings such as `/mnt/user` that also expose the connector folder.

### Copy container names

**Manual option for Unraid and Linux Docker.** In the host terminal, copy this command to [list running and stopped containers](https://docs.docker.com/reference/cli/docker/container/ls/). Automatic discovery skips this step.

```bash
docker --context default ps -a --format '{{.Names}}'
```

Choose **Enter container names**. Paste up to 80 exact names, one per line or separated by commas. Capitalization matters. Keep only the containers you want an enabled agent to see. [Finish setup](#finish-setup).

### Other configurations

Use the section that matches the server being managed. Open Bash on that machine as the account that will run the connector. Use [the connection check](#check-the-route-to-shipmate) to choose the Shipmate address.

### Linux Docker Engine

**Open the terminal on the Docker host.** If Docker runs inside a Proxmox VM, open the VM’s terminal. Check the local default engine and published ports.

```bash
docker --context default version --format 'Docker Engine {{.Server.Version}}'
docker --context default ps -a --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
```

Choose **Docker Engine → Continue → Find containers automatically** or choose **Host status only**. [Finish setup](#finish-setup).

### Proxmox VE

1. Open **Servers → Connect a server → Proxmox VE**. If Shipmate runs inside a VM or LXC, enter its HTTPS address reachable from the node.
2. Choose **Continue → Find guests automatically → Get setup command**. Open **Node → Shell** on the node that owns the guests.
3. [Run the command](#finish-setup). Return to Shipmate and check the VMs and LXC containers by name or ID. Repeat for other nodes. Connect Docker inside a VM separately to monitor its containers.

**For manual setup** these commands list [VMs](https://github.com/proxmox/qemu-server/blob/master/src/PVE/CLI/qm.pm) and [LXC containers](https://github.com/proxmox/pve-container/blob/master/src/PVE/CLI/pct.pm) with the prefixes the wizard needs.

```bash
(
  set -o pipefail
  pveversion
  qm list | awk '$1 ~ /^[0-9]+$/ {print "vm:" $1, $2}'
  pct list | awk '$1 ~ /^[0-9]+$/ {print "ct:" $1, $NF}'
)
```

Choose **Enter guest IDs**. Paste the first column, for example `vm:101, ct:100`. Read-only monitoring needs `pveversion` and the relevant list commands. Approved actions also need access to guest status, configuration, command help and the specific action. [Finish setup](#finish-setup).

### TrueNAS Apps

1. Open **Servers → Connect a server → TrueNAS Apps**. When Shipmate runs as an app on this NAS, select **On this same host** and enter its published web port.
2. Choose **Continue → Find apps automatically → Get setup command**. Open [System → Shell](https://www.truenas.com/docs/scale/systemsettings/shell/shellscreen/) on the NAS. Use an account with a private, persistent home and permission to query the version and [installed apps](https://api.truenas.com/v25.10/api_methods_app.query.html).
3. [Run the command](#finish-setup). Return to Shipmate and check the apps you want. For server health alone, choose **Host status only** to skip app queries.

**For manual setup** you can list the IDs first.

```bash
(
  set -o pipefail
  midclt call system.version
  midclt call app.query | jq -r '.[] | [.id, .state] | @tsv'
)
```

Choose **Enter app IDs**. Paste only the first column. Keep the connector out of the app’s data and database datasets. [Finish setup](#finish-setup).

### Check the route to Shipmate

**Run on the connector machine.** Decide which address it can reach, even if your browser normally uses something else.

| Where Shipmate runs relative to the connector | Wizard choice | Enter at the prompt below |
| --- | --- | --- |
| Same machine with a published [host port](https://docs.docker.com/reference/cli/docker/container/port/) reachable on loopback | **On this same host**, **On this Unraid server** or **On the Linux relay** | Just the host port, for example `8100` for `8100->3000/tcp` |
| Another host, VM, guest or HTTPS-only proxy | **On another machine or behind HTTPS** | The Shipmate HTTPS address, for example `https://shipmate.example.com` |

For a port like `8100`, enter just the digits. The test uses `127.0.0.1` on the machine running the command. A remote connection needs trusted HTTPS without a path, redirect or login page. Use the **Shipmate** address here, even for an Unraid API relay.

```bash
(
  set -o pipefail
  printf 'Shipmate host port or HTTPS address  '
  IFS= read -r address || exit 1
  if [[ $address =~ ^[1-9][0-9]{0,4}$ ]] && (( address <= 65535 )); then
    url="http://127.0.0.1:$address"
  elif [[ $address =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/?$ ]]; then
    url=${address%/}
  else
    echo 'Use a port from 1 to 65535 or an HTTPS address without a path.'
    exit 1
  fi
  reply=$(curl -qfsS --noproxy '*' --max-time 10 --max-filesize 8192 \
    --write-out '\n%{http_code}' "$url/healthz") || exit 1
  jq -esr 'select(length==2 and .[1]==200 and .[0].ok==true) | .[0].version | strings | "Reached Shipmate \(.)"' <<<"$reply" ||
    { echo 'No valid Shipmate reply. Check the address or proxy.'; exit 1; }
)
```

Look for `Reached Shipmate` and the installed version. This checks reachability only. A new pairing still needs a live connector report. If it fails, verify the published port, DNS, certificate and [proxy routes](reverse-proxy.md#server-connector-routes). The wizard is available starting with v0.6.7.

**Check required tools** in the same terminal. The platform commands above must work too. For the API relay, skip the Docker check.

```bash
(
  missing=0
  for tool in bash curl jq sha256sum mktemp realpath flock nohup timeout stat df awk sed cut tr mkdir mv rm rmdir dirname sleep; do
    command -v "$tool" >/dev/null || { echo "Missing $tool"; missing=1; }
  done
  if [ "$missing" = 0 ]; then echo 'Base tools found'; else exit 1; fi
)
```

If a tool is missing, check supported options for that OS before modifying an appliance. [Return to setup](#finish-setup).

### After a reboot

The wizard starts a background process. It leaves boot settings alone. Once storage and services are ready, run the exact restart command saved from your terminal or **Copy restart command** on Unraid. For unattended startup, use your platform’s supported runner and the absolute path to `start.sh` under the same account.

**Lost the folder?** Run this as the original installer account on the connector machine. It lists wizard folders and file permissions without reading credentials or running scripts. On Unraid check the share. On a relay or another Linux host check the account’s home.

```bash
(
  found=0
  for dir in /mnt/user/shipmate-admin/.shipmate-* "$HOME"/.shipmate-*; do
    test -f "$dir/start.sh" && test -f "$dir/connector.json" || continue
    stat -c '%a %U %n' -- "$dir" "$dir/connector.json"
    found=1
  done
  if [ "$found" = 0 ]; then echo 'Check the installer account and mounted storage.'; fi
)
```

Expect `700` on the folder and `600` on `connector.json`. Each name ends in the first eight characters of its pairing ID. If several folders appear, identify the exact trusted one before continuing. Never use a wildcard to run all of them.

**Check one installation locally.** Paste its full folder path at the prompt. This reads the platform and shows a short report. It sends no report to Shipmate and runs no pending jobs. API mode still contacts Unraid.

```bash
(
  set -o pipefail
  printf 'Full path to your trusted connector folder  '
  IFS= read -r dir || exit 1
  [[ $dir == /* && $(realpath -e -- "$dir") == "$dir" && $(stat -c '%u:%a' -- "$dir") == "$EUID:700" ]] || exit 1
  cd -- "$dir" || exit 1
  bash ./shipmate-host.sh ./connector.json --check |
    jq -e '{platform, version, changes, workloads: [.targets[].name]}'
)
```

<details>
<summary>Restart a stopped wizard connector if you lost the restart command</summary>

**This resumes polling and can pick up already approved work.** Verify the path and report above first. Run under the original account. The wizard’s `start.sh` takes a lock. This starts in the foreground so you can watch for errors. Leave the terminal open or stop with Ctrl+C.

```bash
(
  printf 'Verified wizard folder  '
  IFS= read -r dir || exit 1
  [[ $dir == /*/.shipmate-* && $(realpath -e -- "$dir") == "$dir" && $(stat -c '%u:%a' -- "$dir") == "$EUID:700" ]] || exit 1
  cd -- "$dir" || exit 1
  [[ -f start.sh && ! -L start.sh && $(stat -c '%u:%a' start.sh) == "$EUID:600" ]] || exit 1
  bash ./start.sh
)
```

</details>

**Stuck on Install?** Use **Back to settings** if a workload name was wrong or the code expired. Get a new command and code after logout or a Shipmate restart. If the code was claimed, check the private `connector.log` before pairing again. A checksum failure can indicate a proxy login page or a changed Shipmate release. Never skip verification.

## Servers dashboard

Open **Servers** as the owner. Select **Help** at the top of the dashboard or beside **Server management** in an agent’s settings. The [in-app guide](images/servers-help.png) includes setup steps for each connection method, permissions, alerts, app planning, recovery and troubleshooting. On a phone, use **Help topic** to switch sections. Closing Help leaves the setup form intact.

Pick a server to see what is running, when it last reported and what needs attention. The screenshots show simulated workloads in [desktop light mode](images/servers-desktop.png) and [mobile dark mode](images/servers-mobile.png).

![Unraid server showing CPU, GPU, memory and storage charts with three containers](images/servers-desktop.png)

| View | What to do |
| --- | --- |
| **Overview** | Expand a workload to inspect its state and recovery options. Server Doctor explains warning signs and suggests the next check. |
| **App planner** (Apps on mobile) | [Plan an installation or review a release](app-planner.md). Check required ports, appdata, version changes and first-party references. |
| **Files** | [Browse your mapped locations and share a file temporarily](#share-a-file-temporarily). |
| **Alerts** | [Connect a Discord webhook](#discord-alerts) and choose which events to send. |
| **History** | [Review unresolved issues, repair attempts and confirmed recoveries](#issue-and-repair-history). Search or download a monthly log. |
| **Access and notes** (Access on mobile) | Review agent grants, protect workloads and save up to 2,000 characters of operating notes. |

**Protect critical workloads first.** Add their exact names under **Protected workloads** and save. For example, protect your reverse proxy, database, Shipmate and Home Assistant. Protection blocks Shipmate changes by every agent and removes matching automatic restart grants. Removing protection does not restore those grants. New pairings prefill `shipmate`, `Shipmate` and `ShipMate`. Check the actual names, especially on existing pairings.

Use notes for facts such as “Plex needs the media share mounted before starting.” An enabled agent can read these notes and the eight latest events when checking status. Keep secrets out of notes. Use protected names and connector permissions to enforce restrictions.

### Server charts and container controls

> [!TIP]
> **Already connected on v0.6.7?** Update Shipmate, then use **Overview → Add workloads → Manual setup and connector updates → Update the host connector**. Updating the app leaves the script on your host in place. You can update the script and add containers together.

#### Save containers over SSH

On a paired Docker or Unraid server with SSH connected, open **Overview → Add workloads → Find containers over SSH**. Pick the names or choose **Select all**, then choose **Save selected workloads**. The dashboard shows the saved result. Existing connector entries stay in place.

- **Monitor only** is the default. Shipmate stores the checked names and checks them over SSH about every 30 seconds while the connector reports. This works with a 0.6.10 SSH connector without another terminal command. Standard repairs can verify presence. Live checks and Host terminal can report Docker state and health when available. A failed read means unknown. Agents with server access can see saved names. This choice grants no new log, action or shell permissions.
- To stop monitoring a saved SSH entry, open the same checklist, uncheck it and save. Clearing the last selection changes the button to **Stop SSH monitoring**. Forgetting the SSH key or changing the SSH endpoint clears this list. The connector's existing workloads stay configured.
- **Add to connector** appears on updated hosts that already allow Host terminal and approved actions, with the connector file in a private folder. Select this option **before** selecting the names to add. It appends exactly those names to the host configuration. Existing action permissions and any enabled owner log access now apply. No container restarts. Check the next report and re-enable the desired agent SSH grants under **Access** after the configuration changes.
- If you already use Host terminal and need **Add to connector**, update the installed host script once using **Manual setup and connector updates** below. You can also use the manual workflow to add names without granting terminal access. Keep critical services protected.

Shipmate checks the current inventory before saving. If a server, permission or container list changed, run discovery again and review the selection. For an uncertain host save, check the next report before retrying.

#### Manual setup and connector updates

1. **In Shipmate** → Open the existing server and select **Add workloads → Manual setup and connector updates**. Run **Copy list command** on the host to see Docker names, Proxmox guest IDs or TrueNAS app IDs. Paste the names you want in the wizard. Existing names stay in place.
2. **Pick permissions** → Leave actions and logs off for health checks. You can also use **Update the host connector** alone on a local connector. It downloads the matching script from your Shipmate, checks its SHA-256 digest and runs a local test. Save any custom script edits first. The native API relay uses separate scripts.
3. **On the host** → Paste **Copy update command** into the indicated terminal. Review the complete list and existing agent grants. If enabling actions, type `allow` only after checking the list. Type `add` to save. The command checks the original configuration and every target before saving. A wizard install waits for the old connector to stop and starts it again. For manual installs, restart your service.
4. **Verify** → Wait for the next report. Confirm every expected name appears. Changes and log access cover **all configured containers**. If the host reports a missing name, fix it before trying again.

**If the update stops before asking you to type `add`**, the saved list and the installed script stay in place. A verified download only confirms the file checksum.

- **Docker reports `map has no entry for key "Health"` or only some containers appear** — Older connectors could miss containers without a health check. Upgrade Shipmate, select **Update the host connector**, then copy and run a fresh update command. Leave the names in your list. Containers without a health check can still report their running or stopped state.
- **Over 80 workloads** — The form estimates the total from the latest report. The host counts the full saved list, including missing entries. With one saved name you can add 79 new names. Pasting a saved name once does not use another slot.
- **The connector did not report a name** — Check the exact spelling and the installer’s access. A container can appear in the Docker list even when inspection fails. Existing names are checked too. On local Docker or Unraid, paste the following as the original installer and enter the reported name. It prints only the container name on success. A leading slash is normal.

  ```bash
  (read -rp 'Container name  ' name && docker --context default container inspect --format '{{.Name}}' -- "$name")
  ```

- **On-demand logs unavailable** — When enabling logs, choose **Update the host connector** and copy a new command. If checking workloads alone fails, check the named workloads first.
- **Local connector check failed** — Review the preceding terminal error. Keep the private configuration and token on the host.

**How often does it update?** The connector collects a snapshot locally, sends it to Shipmate and waits 10 seconds between routine polls. The dashboard fetches the latest saved report every 15 seconds. Opening more dashboards does not run more host commands. **Refresh** retrieves the latest report on demand.

**Do I need SSH?** Monitoring works through the outbound connector. [Optional SSH repairs](#optional-ssh-repairs) add on-demand discovery after pairing and edits to selected app settings.

- Local Docker and Unraid use one [bulk inspection](https://docs.docker.com/reference/cli/docker/container/inspect/) of the monitored names. Optional diagnostics and backups can add work.
- Read-only Proxmox checks the relevant guest lists once per report. Approved actions retain the individual status and configuration checks.
- TrueNAS reads one app list per report when apps are selected. Only monitored workloads go into reports.

**Charts** show recent CPU, GPU, memory and filesystem use. Choose **View readings** for exact times and percentages. Shipmate keeps up to 60 recent readings in memory. A restart clears the charts. A gap means no recent reading. The local connector checks for NVIDIA `nvidia-smi` and AMD `gpu_busy_percent`. If several GPUs report, the chart shows the busiest. The Unraid API relay displays only readings from the server.

**Open a container under Workloads** to see its controls.

| Button | What happens |
| --- | --- |
| **View logs** | Requests up to 80 recent [Docker log lines](https://docs.docker.com/reference/cli/docker/container/logs/) from the selected local container. **Refresh logs** requests a new excerpt. **Hide and clear** removes it from the viewer. |
| **Start** | Reviews the action for a stopped, exited or created container. |
| **Stop** or **Restart** | Reviews a service interruption for a running container. Check active users and unsaved work first. |

> [!WARNING]
> **Logs can contain secrets.** Enable **Allow on-demand Docker logs** only for trusted workloads. Requests are limited to recent output (up to 12,000 bytes before filtering). The connector hides common sensitive lines, but filtering can miss secrets. Shipmate sends the excerpt to the requesting owner and records the request without the text. It keeps excerpts out of chat, alerts and history. The native Unraid API option does not support this viewer.

Owner controls require a live report, an unprotected target and **Allow approved workload actions**. Check the version, impact and official references, then confirm. Each review expires after two minutes. A changed container or stale plan needs another review. If an outcome is unknown, inspect the host before taking another action. Agent permissions stay separate.

### Optional SSH repairs

> [!IMPORTANT]
> **Seeing a CPU graph and no containers means Shipmate may only have host access.**
> Go to **Servers → Overview → Add workloads** first. SSH is optional for monitoring and normal container controls. Adding a login alone grants no agent access.

Use this with the **local** Unraid or Linux Docker connector. Keep its polling process running. The native Unraid API relay, Proxmox and TrueNAS use their existing controls.

1. Open **Overview → Add workloads**. Choose **Update the host connector** on an older installation, then run the update command in the original host terminal. Back up custom script edits first.
2. Go to **Access → SSH repairs → Create restricted SSH key**. Choose **Copy setup command**. Paste it in Bash as the connector owner. On Unraid use the web terminal on the server. Look for `) # END SHIPMATE SSH` at the end and press **Enter** once. Review the line beginning with `restrict,command=`. Type `allow` only at the **Type allow** prompt. This appends a single key to that user’s `authorized_keys`. Never install the key without the restriction.
3. Enter the host’s LAN name or address reachable **from the Shipmate container**, SSH port and login user. Paste only the last line beginning with `ssh-ed25519` from the trusted host terminal. Choose **Test and enable SSH**. If the test fails, verify the connector, SSH service, login and host key at the console. Share accounts on [Unraid](https://docs.unraid.net/unraid-os/system-administration/secure-your-server/user-management/) cannot log in over SSH.
4. Open **Overview → Add workloads → Find containers over SSH**. Check a few names or choose **Select all**, then **Save selected workloads**. Review [how saved SSH monitoring differs from adding to the connector](#save-containers-over-ssh) before extending action or log permissions.
5. Open one agent’s **Settings → Server management**. Choose **Inspect only** for monitoring or **Manage with approval** for repair proposals. In a personal owner chat, try “Which containers can you see on tower? Check why demo stopped. Ask before changing anything.” Keep automatic recovery off if you want to review each start.

> [!TIP]
> **Seeing a blank `>` prompt?** Bash is waiting for more input. Press **Ctrl+C** once to cancel. When the normal shell prompt returns, copy the full setup command again. The new command is a single line that may wrap on screen. Older multiline commands end with `)` on a line by itself. Never type `allow` at the `>` prompt. An already installed matching key skips the approval prompt and prints the public host key again.

To verify the names and public host key independently, run these on the Docker host.

```bash
docker --context default ps -a --format '{{.Names}}'
cat /etc/ssh/ssh_host_ed25519_key.pub
```

**What the key permits by default.** Shipmate encrypts a dedicated private key using its instance secret and verifies the Ed25519 host key on every connection. The [OpenSSH forced command](https://man.openbsd.org/sshd.8#AUTHORIZED_KEYS_FILE_FORMAT) accepts structured requests for a pairing check, container discovery, selected settings and approved operations. Standard repairs offer no terminal, forwarding, arbitrary command or file browser. The agent never sees the key. Only the owner sees the discovery checklist. Agents with additional live checks can also read the live inventory. Agents with server access can see monitored workloads, including names saved for SSH monitoring. Its SSH start, stop and restart requests use the same version, approval, identity and state checks as the polling connector. Owner controls, automatic recovery and connector workload monitoring continue through the connector. SSH-only monitoring uses a separate read-only check.

> [!WARNING]
> Keep SSH private on a LAN or VPN. The SSH account can control Docker. Protect the connector, all parent directories, SSH login files, backups and Shipmate secret from other users and agent workspaces. Use a private admin share on Unraid. Verify key persistence and the restricted login after reboot. Keep separate console access.

### Server tasks in chat

Use a one-on-one owner chat with a tool-capable agent assigned to that server. The agent receives a built-in procedure for the reported platform. No skill download is required. An **Inspect** grant covers investigation and research. **Manage with approval** and the corresponding connector permissions are required for changes. Enable **Let agents read public web pages** for release checks and live documentation checks.

Try these requests with your own server and workload names.

- *Discover all Docker containers on tower, including stopped ones. Show me the additions and ask for approval to monitor them.*
- *On tower, propose adding media and photos to the connector for management. Explain what access that grants.*
- *Check monitored apps for updates. Show the installed build, current stable release, source, migration risks and unknowns. Make no changes.*
- *Plan a persistent install of Grafana. Check ports, storage, backups and how to undo it. Show me what needs approval.*
- *Find out why media is restarting. Compare health, exit status, memory and dependencies. Propose one fix and verify recovery after I approve.*

A read-only investigation covers that request. You can ask for a repair in the same conversation afterward. With **Manage with approval** and the required host permissions, the agent can prepare a new plan. Each change needs a separate approval card. A previous inspection, an approval in plain text or a shared chat link grants no permission to change the host.

#### Change a proxy destination

On a local Unraid or Docker connector, Shipmate can change the default forwarding address of a single Nginx Proxy Manager 2.x proxy host. The JSON file editor and the list of editable fields are independent of this operation. No additional script update is required if Host terminal already works.

1. Under **Servers → your server → Access → SSH repairs**, check **Host terminal** and enable **Request terminal commands** for your managing agent. Review the [host access warning](#ssh-host-access). Approved actions must be enabled on the connector. Automatic Docker and disk checks are optional.
2. Expand **Nginx Proxy Manager**. Enter its exact Docker name and trusted admin URL as reachable from Shipmate. Use the management endpoint without a path, such as `https://proxy.example.net`. Avoid the public address of the service being forwarded. Confirm you have the correct server and use HTTPS. An HTTP connection to a private IPv4 address needs explicit consent and exposes login details and tokens to anyone who can observe that traffic.
3. Sign in with a Proxy Manager account that can manage the required proxy host. Include a verification code if enabled. Keep credentials out of chat. Shipmate stores only an encrypted session token in memory. Reconnect after expiration, SSH reconfiguration or a Shipmate restart. **Disconnect Proxy Manager** drops the local session and invalidates pending plans.
4. In a direct owner chat, ask *Where does printer.example.net on tower point?* For a change, try *Change printer.example.net on tower to 192.168.1.48. Keep the scheme, port and SSL settings. Show me the approval.*
5. Check the admin address, exact domain, current and proposed targets, port, certificate and Force SSL. **Allow once** authorizes only that plan. This may reload Nginx and expose a different service to public traffic. Check access controls before approving. Custom locations and advanced rules may route some requests separately.

The agent can look up an exact enabled entry. It cannot select a wildcard, shared alias group, duplicate match, protected container or a public destination. Use a private IPv4 address without a port. Shipmate rechecks the host and permissions before sending only `forward_host`, then reads back the destination, port, scheme, certificate, SSL flags, access controls and custom routes. Avoid simultaneous edits during the update. If verification fails, inspect Proxy Manager before any further action. Test the application separately. For rollback, request a fresh review with the previous private IP or use Proxy Manager directly.

Official references include the [Nginx Proxy Manager API schema](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.17.1/backend/schema/swagger.json) and [proxy host update fields](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.17.1/backend/schema/paths/nginx/proxy-hosts/hostID/put.json).

#### Review container additions

Enable **Automatic Docker and disk checks** for the exact managing agent. The agent discovers the current list and resolves a request for all containers before requesting approval. Review the server, mode and every new name. No existing selection is removed. An inventory or access change invalidates the plan. The combined limit is 80.

- **Monitor only** saves read-only tracking in Shipmate. This works with the local 0.6.10 connector and live checks. The dashboard can also track presence over standard SSH.
- **Add to connector** requires the local 0.6.11 or newer connector, Host terminal, approved actions and both SSH switches. It extends existing action permissions and any enabled owner log access. Protected names are excluded from bulk management. Check the next report and review agent grants under **Access** after the policy changes.

#### Review a Bash script

Update Shipmate first. For scripts, update the local host connector once under **Overview → Add workloads → Manual setup and connector updates → Update the host connector**. Review the command, back up any local edits and run it in the original host terminal. Wait for a fresh report. Under **Access → SSH repairs**, verify **Host terminal**, approved actions and **Request terminal commands and scripts** for the assigned agent. Read the [host access warning](#ssh-host-access).

A single approval covers the displayed Bash text and exact optional input. Limits are 16,384 ASCII characters of Bash, 2,048 ASCII characters of input, and 120 seconds. Tabs and line feeds are supported. Input is shown as a quoted string with escaped line breaks. There is no live prompt or persistent shell. Never send passwords, tokens or answers that change access. Scripts run with the SSH login's permissions. Output may enter chat and reach the model. Review all lines, including the end of a long script. Approval expires within five minutes. A timeout or a failed script can leave partial changes. Verify the actual host before further action.

#### Platform procedures

Agents request `server_status` with an exact host and one of `inventory`, `install`, `updates` (check only), `update`, `repair`, `rollback` or `maintenance`. Check the reported version, agent scope and connector options. The [app planner](app-planner.md) checks publisher references. Each proposed change uses a new plan and a one-time owner decision. Confirm the new report, application health and data before declaring recovery.

| Connection | Workflow and official references |
| --- | --- |
| Local Unraid | Keep [templates and appdata](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/managing-and-customizing-containers/) under their existing manager. Check [Docker problems](https://docs.unraid.net/unraid-os/troubleshooting/common-issues/docker-troubleshooting/) and storage first. Use native controls for template installation. |
| Local Linux Docker | Use a restricted launch for a stateless test. For a persistent deployment use the verified project and [volumes](https://docs.docker.com/engine/storage/volumes/). An enabled host terminal can run reviewed [Compose](https://docs.docker.com/reference/cli/docker/compose/up/) operations. Preserve the old configuration and image before updating. |
| Unraid API relay | Use the [API](https://docs.unraid.net/API/how-to-use-the-api/) for reported controls. The relay cannot run host scripts. Use Unraid for installs and updates. |
| Proxmox VE | Check guest ID, node, storage, backups and native permissions in the [administration guide](https://pve.proxmox.com/pve-docs/pve-admin-guide.pdf). Shipmate can request start and graceful shutdown when reported. Connect the guest separately for Docker management. |
| TrueNAS Apps | Use the [Apps guide](https://apps.truenas.com/managing-apps/) and the API for your installed train. Shipmate can request start, stop and redeploy. Use TrueNAS for installs, upgrades and rollback. Redeploy keeps the existing version. |

### SSH host access

Use this option for a local Docker or Unraid host with working SSH. Existing pairings stay on **Standard repairs**. Choose the least access the task needs.

| Mode | What an enabled agent can do |
| --- | --- |
| Standard repairs | View monitored workloads and propose supported operations on permitted targets. |
| Live checks | A status check reads Docker states, including stopped and unmonitored containers, and available disk slots. If exactly one mapped Unraid drive reports disabled or invalid, Shipmate also requests SMART counters. An agent can request readings for a listed device without an approval prompt. There is no periodic drive scan. |
| Host terminal | A managing agent can propose a Bash command or, after a connector update, a script with optional input. The owner sees the login, host, full text, input and references and must approve each run. Checks and terminal requests have separate agent switches. |

> [!WARNING]
> **Host terminal gives the paired Shipmate installation the privileges of the SSH account.** An approved command can access data outside the monitored list, including protected workloads and credentials. A root command can destroy data. An attacker controlling the installation or its private key could use the same privileges. Keep standard repairs if you need enforceable workload restrictions. Never put credentials into a command. Output is sent to the model and may persist in chat. Filtering cannot remove every secret. See the [Unraid command line guide](https://docs.unraid.net/unraid-os/system-administration/advanced-tools/command-line-interface/).

1. Open **Servers → your server → Access → SSH repairs → SSH host access**. Wait for a fresh report. The SSH login identifies the account a command runs as. The local connector controls which actions that account can accept from Shipmate. If you see **Host terminal enabled**, skip to step 3. If your agent already appears under **Can request commands**, no setup is needed.
2. Choose **Host terminal**. For a read-only connector, **Copy combined setup command** enables both approved actions on all configured workloads and terminal requests. It leaves the workload list unchanged and works with an empty list. If actions are already on, use **Copy host access command**. Run the command as the original installer on the host. It verifies and replaces the local connector script, so back up custom edits. Review the full list and warning. Type `TERMINAL` once to save. For inventory and disk health alone, choose **Live checks** instead and type `add`. Wizard installs restart the connector automatically. Restart a manual install using its existing service.
3. Wait for a fresh report. Grant **Manage** to the agent on this host. Under **Choose managing agents**, enable **Automatic Docker and disk checks**, **Request terminal commands**, or both. Each switch saves immediately. A changed connector configuration requires new grants. A different SSH endpoint or losing Manage clears the grants.
4. Start a one-on-one owner chat. Try *List Docker containers outside monitoring. Which Unraid slot reports a problem? Read its SMART counters and explain what remains unknown.* The server needs `lsblk` and [smartctl with JSON support](https://manpages.debian.org/trixie/smartmontools/smartctl.8.en.html) for disk checks. Standby checks may wake some devices. Unavailable readings and missing slots remain unknown. Compare with [Unraid disk health](https://docs.unraid.net/unraid-os/system-administration/monitor-performance/smart-reports-and-disk-health/). Discovery leaves the selection unchanged. Use **Overview → Add workloads** or [request a reviewed addition in chat](#server-tasks-in-chat).
5. To test the terminal, ask *Show the hostname and uptime using an approved terminal command.* Review the exact command and decline anything unexpected. The published version and topic guide provide context. They cannot certify arbitrary Bash. The tool requires matching public documentation and a live connector. Each command starts in the login account’s home directory without a terminal session, input or persistent state. Single-line commands are limited to 512 printable ASCII characters with a 45-second timeout. Longer jobs use the [script review](#server-tasks-in-chat). Results include the exit code and up to 12,000 bytes of filtered output. A timeout or lost connection can leave effects behind. Check on the host before trying again.
6. Use **Revoke host access** to clear the agent’s extra rights. To withdraw terminal authority from the installation, choose **Standard repairs** and run the removal command. In an emergency, remove the matching `shipmate-` key line on the host and forget the SSH key in Shipmate. Revocation does not undo an already dispatched command.

If you see **Waiting for host report** after a restart, give the connector time to reconnect. Check the last report on Overview before rerunning any command. **Terminal setup incomplete** means the connector reported terminal mode with workload actions disabled. Use the combined command. If the host warns about existing launch images, diagnostics, automatic restarts or file rules, review those settings locally before enabling actions.

#### Allow one configuration edit

1. Back up the application data. Choose a test workload. Check its host mapping with the [Unraid container guide](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/managing-and-customizing-containers/) or [Docker bind mount guide](https://docs.docker.com/engine/storage/bind-mounts/).
2. Under **Access → SSH repairs → Choose editable JSON settings**, choose a monitored container, a unique alias such as `display`, the host path such as `/mnt/user/appdata/demo/settings.json`, and the exact keys. An example key is `refreshSeconds`. Use actual keys supported by the application. Run the permission command on the host. It displays the final list for review. Reusing an alias replaces that grant.
3. Ask the managing agent to inspect the setting. For example, “Check the display refresh interval for demo. Propose changing refreshSeconds from 30 to 60.” Stop the container with separate approval before editing. Review the alias, old and new value, documentation and impact. The platform references establish the version and storage arrangement. Verify the setting’s meaning in the application manual.
4. A successful edit saves a private `before-<container>.*` copy beside `connector.json` and replaces the file atomically. Check the file before approving a separate start. To recover, leave the container stopped and restore the original content from the private backup with the original permissions. If an operation reports an unknown outcome, inspect first.

**Limits.** Use an existing JSON object up to 64 KiB with one property per line, ordinary paths without spaces, a real bind-mounted directory and no links. Supported paths are under `/mnt/<pool-or-user>/appdata/<app>/`, `/srv/<app>/`, `/opt/<app>/` or `$HOME/appdata/<app>/`. Up to eight aliases can each expose ten existing top-level booleans, signed 32-bit integers or simple strings up to 64 characters. A new value must have the same type. A file or policy change invalidates the edit. Avoid concurrently written directories and settings that affect credentials, security or command execution. Only choose values safe to put in agent context, approvals and audit history.

**Revoke access.** Use **Remove all file permissions** and run its command to clear local file grants. Turn off the agent’s access separately. **Forget SSH key** deletes Shipmate’s key and invalidates waiting plans. Also remove the corresponding `shipmate-<server id>` line from `authorized_keys` on the host and any persistent copy. This leaves polling and existing connector permissions in place.

### Issue and repair history

**Click the amber “issues flagged” button on a server** to open the latest warnings and critical issues. Each expands to show the affected workload, evidence and a suggested next step. Open **Servers → History** any time to review older events.

| What you need | Where to look |
| --- | --- |
| What still needs attention? | **Unresolved** shows issues with no confirmed recovery. A missing workload or an offline connector leaves its issues open. |
| Did the problem clear? | **Cleared** shows the original issue and the time a later report confirmed recovery. **All issues** includes escalations and recovery events. A problem that comes back gets a new entry. |
| What did we try? | **Repairs** shows owner, agent and automatic actions with their outcomes. A completed command can leave an issue unresolved. An unconfirmed result means Shipmate has no final answer. Check the server before retrying. |
| What happened to one specific issue? | Choose **View timeline** on a flagged issue or in History. The timeline includes the first warning or critical report, escalations, linked repair notes and any confirmed recovery. **Download timeline** saves just that occurrence across all months. |
| Did someone fix it manually? | Use **Add repair note** inside the timeline to record the work and outcome against that issue. You can still add a note after recovery. For unrelated maintenance, use **Add repair note** in the main History list and select the server or workload. Leave out secrets. |
| How do I keep a monthly copy? | Pick a month and choose **Download log**. The text file covers all matching pages for that server. Choose **Reset** first to download everything. Times and month boundaries use UTC. |

For example, if disk usage triggers an alert on Monday, clears on Tuesday and rises again on Friday, each occurrence has its own timeline. Monday's notes stay with Monday's alert. Marking a note **Repaired** records your assessment. The issue stays open until a report confirms recovery. The timeline includes automatic start attempts and blocks linked to the exit that triggered them. Other actions stay in **Repairs** because several problems can affect the same workload.

Shipmate records warnings and critical issues without enabling agents or webhooks. The owner-only log lives in PostgreSQL, is included in Shipmate database backups and has **no automatic age or entry limit**. Monitor free space as it grows. The dashboard and agent context use a short preview. Manual repair notes stay out of agent context, Discord and the overview. The log records what Shipmate observed, actions run through Shipmate and the notes you add. It cannot see unrelated work performed outside Shipmate.

> [!IMPORTANT]
> On upgrade, Shipmate imports the previous summaries still available (up to 40 per pairing) without guessing their resolution. Discarded entries cannot be restored from that list. **Download your log before disconnecting a server.** The old pairing leaves the dashboard and a new pairing starts its own history.

### Discord alerts

1. In Discord, open **Server Settings → Integrations → Webhooks**. [Create a webhook](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks) for a private channel and copy its URL.
2. In Shipmate, open **Servers**, select the server and choose **Alerts**. Paste the URL. Use **Clear all** to start with an empty checklist, **Select all** for every event or **Defaults** for critical issues, their recoveries and both connector events.
3. Check **Warning** or **Critical** for each issue you want. Check **Cleared** beside that issue for a follow-up once it ends. A dash means that level is unavailable. **Connector offline** and **Back online** work independently.
4. Choose **Enable alerts** or **Save alerts**. **Send test** posts a test message to Discord. To change the checklist later, leave the replacement URL blank.

> [!TIP]
> **Only want urgent disk alerts?** Choose **Clear all**. In the **Low disk space** row, check **Critical** and **Cleared**. Shipmate alerts at 95% full and sends the follow-up below 85%. Add **Warning** if you also want the earlier alert at 85%.

The checklist covers disk, memory, CPU, system load, Unraid array faults, workload failures, failed health checks, memory kills, unexpected exits, restart loops and repeated restarts. Availability depends on the platform and monitored workloads. Missing data never counts as recovery. The previous presets carry over automatically. Each server has its own choices.

**Pause without losing the URL** by choosing **Clear all → Pause alerts**. To resume, check events and save. **Remove webhook** forgets the saved URL. Delete the webhook in Discord too if it may have leaked.

Alerts start off. The saved URL is encrypted. Messages contain the server alias, event category and alert level. They omit container names, logs and notes. If Shipmate itself goes down, it cannot send an alert.

### Share a file temporarily

> [!IMPORTANT]
> **Files starts off.** Map only the files or folders you intend to share, with **Read Only** access. Never map `/mnt/user`, the private connector share, backups, appdata, or a home directory. Browsing a server requires a separate read-only mapping into Shipmate, even when monitoring already works.

In **Servers → Files**, enter a folder label or the exact filename, then choose **Copy container path**. For **Unraid → Docker → Shipmate → Edit**, set one variable and add a separate path for each location. This example uses a server named `tower` and a folder labeled `Projects`. The server name must match exactly.

| Setting | Value |
| --- | --- |
| Variable key | `SHIPMATE_FILE_ROOT` |
| Variable value | `/srv/shipmate-files` |
| Host path | `/mnt/user/shipmate-outbox` |
| Container path | `/srv/shipmate-files/tower.locations/Projects` |
| Access mode | **Read Only** |

**Want another folder or just one file?** Leave the existing mapping in place. Open **Files → Add another folder or file** for the next destination. Pick a different folder label or keep the file’s original name and extension. Shipmate streams the file without uploading a copy. Older direct mappings to `/srv/shipmate-files/tower` still work.

For **TrueNAS** use the Shipmate app’s storage settings. For **Proxmox** the source must be available inside the VM or LXC running Shipmate. When the files live on another machine, first mount a selected read-only network share on the Shipmate host. Monitoring never gives Shipmate access to remote files.

For Docker Compose, merge the entries you need into the existing Shipmate service. Replace each source with an existing file or folder on the machine running Shipmate. Keep the rest of its environment and volumes.

```yaml
environment:
  SHIPMATE_FILE_ROOT: /srv/shipmate-files
volumes:
  - /mnt/user/shipmate-outbox:/srv/shipmate-files/tower.locations/Projects:ro
  - /mnt/user/designs/exports:/srv/shipmate-files/tower.locations/Designs:ro
  - /mnt/user/reports/summary.pdf:/srv/shipmate-files/tower.locations/summary.pdf:ro
```

1. Apply the settings and restart Shipmate. Open **Servers → tower → Files**. Browse a folder or search the current listing.
2. Choose **Share** on a file. Pick **1 hour**, **24 hours** or **7 days**, then **Create link → Copy link**.
3. **Anyone with the link** can download the file without signing in if they can reach your Shipmate address. A LAN address only works for people with access to that network. Use your trusted HTTPS address for remote sharing.
4. **Active links → Revoke** stops future downloads. You cannot recall copies already downloaded. Create a fresh link after editing or replacing a file.

The explorer is read-only and requires Linux with procfs. A mapping can point to a folder or a single file. Hidden files, common credential names, links and mounts inside a mapped folder are restricted. If you replace a directly mounted file, remount it and create a new link. It scans up to 1,000 directory entries per folder. Use smaller subfolders if you see a truncated listing. To turn it off, revoke the links, remove the variable and mappings, and restart Shipmate.

## What can I delegate?

| Choose this platform | Put in `targets` | Changes available with approval |
| --- | --- | --- |
| Unraid on the host | Exact Docker container names, such as `media-test` | Start, stop, restart, launch a restricted standalone container, optionally capture host diagnostics |
| [Unraid via API](unraid-api.md) | Exact primary Docker names | Start and stop. Restart requires Unraid API 4.36.0 or newer. |
| Docker Engine on another Linux host | Exact container names | Start, stop, restart, restricted launch |
| Proxmox VE | `vm:101` for a VM or `ct:100` for an LXC guest on this node | Start or request a graceful shutdown with the native guest tool |
| TrueNAS Apps | Exact installed app IDs | Start, stop, redeploy with the native Apps API |

On Unraid and Docker Engine, the local Docker connector also supports [optional SSH repairs for selected JSON fields](#optional-ssh-repairs) and [private configuration snapshots, rollback and updates](server-recovery.md) for eligible operations. A separately enabled [maintenance policy](#monitoring-and-automatic-recovery) can start a failed container. All chat changes require approval.

Depending on the connector, an enabled agent can inspect version, uptime, one-minute load, available and total memory, disk use for one path and selected workload states. For Docker this includes health (if configured), restart count, exit code and the out-of-memory flag. On Unraid the connector also reads [array state and disk counts](https://github.com/unraid/api/blob/c3cd86c6d0b8520bafd824245f1ef31dec681efd/api/src/core/types/states/var.ts) when available. Missing data means **unknown**. Check the Unraid Main tab before acting on any storage warning.

The connector has no general shell or file editor. It cannot change arrays, pools, shares, host networking, credentials, OS packages or templates, delete workloads or reboot a server. [Docker log access](#server-charts-and-container-controls) is a separate owner option. For a Docker VM running on Proxmox, pair the **VM** separately as Docker Engine to manage its containers. Use the native option on each appliance. Other operating systems and hypervisors need their own adapters.

## 1. Pair one server

**Manual alternative for existing runners.** If you used the wizard, [skip to verifying access](#3-verify-isolation-before-allowing-changes). Do not start a second connector for the same pairing.

1. Open **Servers → Connect a server**. Set the name, platform and address as in the wizard. Select **Continue**. Choose **Host status only** or enter exact names or IDs and keep **Read status only**. Automatic discovery needs the guided setup command.
2. Expand **Advanced · Manual installation**, then select **Create connector → Copy private JSON**. This option creates a permanent pairing immediately. Save its only token copy privately on the host before closing the dialog. If lost or exposed, disconnect and pair again.

## 2. Set up the host read-only

**If you selected Native Unraid API**, follow [the API setup](unraid-api.md#pair-the-connector) for this step. Return to step 3 once you have verified the report.

**Upgrading an existing connector?** Stop the process, keep your private JSON and replace the connector script with the one from your new Shipmate build. Run the local check below before restarting. Existing grants remain in place. Optional features start off. Keep the previous script and its matching JSON together in case you roll back Shipmate.

Use a trusted local terminal. The host needs Bash, jq, curl, GNU-style `timeout`, `stat`, `sha256sum`, `df`, standard Linux text utilities and the relevant native tools. For Unraid use the host Docker CLI and optionally `diagnostics`. Proxmox uses `pveversion`, `qm` and `pct`. TrueNAS uses `midclt` with the job-based Apps methods. Run under a trusted account with the minimum necessary permissions. Docker access is highly privileged even when Shipmate is configured for inspection. If your appliance lacks a prerequisite, stop and check vendor support before changing the base OS.

Choose a **new, private directory** on a persistent filesystem that enforces Unix permissions. On Unraid use a dedicated, non-exported share outside appdata, project paths and container mappings. Avoid the flash drive for the token. Verify no other user or container can write to the directory or its parents. The example assumes you already set up a private share named `shipmate-admin`. Adjust it for your host.

The next block creates a new directory and opens a local editor. If the directory exists, it stops. On other Linux platforms it uses the current user’s home. Continue in the **same terminal** only after the editor opens and you save the file.

```bash
base="$HOME"
if test -r /etc/unraid-version; then base=/mnt/user/shipmate-admin; fi
umask 077
test -d "$base" && test ! -L "$base" && mkdir -m 700 -- "$base/tower" &&
  cd -- "$base/tower" && nano connector.json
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
- Leave **changes**, **images** and **diagnostics** as shown. Save the file, clear your clipboard and close the dialog in Shipmate once you have saved the only token copy.

Download [shipmate-host.sh](../deploy/hosts/shipmate-host.sh) from the **same tag or commit** as your Shipmate build. Review it and transfer it into this directory. Never pipe a network download directly into a privileged shell.

<details>
<summary>Copy the download command for Shipmate v0.6.7 only</summary>

> [!IMPORTANT]
> **Older release only.** Use this if [the address check](#check-the-route-to-shipmate) printed `0.6.7`. This version predates the discovery checklist, local CPU/GPU charts and on-demand logs. For a newer build use its matching wizard or script.

This downloads the exact [v0.6.7 script](https://github.com/Addison16/ShipMate/blob/v0.6.7/deploy/hosts/shipmate-host.sh) and checks its digest. Review the file before running it.

```bash
(
  set -eu
  umask 077
  test -f connector.json
  test ! -e shipmate-host.sh && test ! -L shipmate-host.sh || exit 1
  tmp=$(mktemp ./.shipmate-download.XXXXXXXX)
  trap 'rm -f -- "$tmp"' EXIT
  curl -qfsS --max-time 30 -o "$tmp" https://raw.githubusercontent.com/Addison16/ShipMate/v0.6.7/deploy/hosts/shipmate-host.sh
  printf '%s  %s\n' f9dfd44cc3963fb69014b92d6cb87239b6d82403e95aa9a665eba1ce1eae0ada "$tmp" | sha256sum -c -
  mv -n -- "$tmp" shipmate-host.sh
)
```

</details>

After reviewing the script, run this from the private directory.

```bash
chmod 600 connector.json shipmate-host.sh &&
  bash ./shipmate-host.sh ./connector.json --check
```

`--check` only prints a local report. Confirm the exact platform, OS or engine version, expected workload names, disk usage and **changes false**. It can print workload identifiers, so keep the output private. Compare with the actual admin console. If anything is missing or wrong, stop here.

**Send one test report** only after verifying the read-only settings. With changes enabled, even `--once` can pick up approved work.

```bash
bash ./shipmate-host.sh ./connector.json --once
```

**Start polling** only once the server appears online. Run one copy. This command runs in the foreground and polls about every ten seconds.

```bash
bash ./shipmate-host.sh ./connector.json
```

Leave it running while testing. Stop with Ctrl+C. For unattended use, configure your host's supported service runner to start exactly one copy of the foreground command after storage and the platform services are available. Use absolute paths, a trusted PATH and the same file owner. Do not put the token in a startup command. Restart the connector after editing the JSON.

## 3. Verify isolation before allowing changes

1. Wait for **Online** in the agent's settings. Open **Connector details** and check the workload list. Select **Inspect only**. All other agents stay **Off** for this server.
2. In a normal one-on-one web chat with that agent, paste this request.

   ```text
   Check the connected server. Which workloads look unhealthy? Report available disk and memory readings, array warnings if supported, and possible causes. Make no changes.
   ```

3. Confirm the answer against your dashboard. Check a second agent's settings to verify it is **Off**. The tools are unavailable in delegated tasks, routines, groups, disappearing private chats, project chats and messaging integrations. Use an engine that supports Shipmate tools.
4. If inspection is all you need, leave the connector read-only. The owner can still see the reports in settings even with every agent off.

## 4. Allow one reviewed change

1. Check your backup, a maintenance window and the recovery steps for this workload. If the wizard already enabled workload actions, verify the reported settings. For a read-only installation, stop the connector, set `"changes": true` in the private JSON, run `--check` again and restart it. Keep **Let agents read public web pages** enabled in Shipmate's Web search settings. Shipmate needs outbound HTTPS to the official documentation.
2. Set **Manage with approval** on the one agent and server you want. This is independent of Full access, tool permissions and MCP. Never give an agent separate admin credentials, host mounts or management tools that could bypass this boundary.
3. For the Unraid example, replace `tower` and `media-test` with the exact server and test container names. Paste this in chat.

   ```text
   Investigate media-test on tower. If a restart is appropriate, show me the official guidance for my installed version, the impact and a recovery plan. Wait for my approval. Verify the result afterward.
   ```

4. Read the card in the signed-in app. Check the agent, server, version, precise target, operation, impact, reason and official sources. Open the links. **Decline your first test** and confirm nothing happened. For a real change ask again, check the fresh plan and approve once. Each chat request to change a server needs its own approval.
5. Confirm the result in Shipmate and in the native dashboard. Check the actual service too. A successful command alone cannot establish that an app is healthy. Review the audit log for agent access and change outcomes.

## Monitoring and automatic recovery

Open **Servers → Monitoring** for [agent checklists, repair verification, threshold settings, the optional companion and an independent watchdog](server-monitoring.md). Review the agent’s access there. To change grants use **Change access**. Existing connectors do not need to be replaced.

Start with alerts. In **Agents → select the agent → Settings → Server management**, find the server, grant **Inspect only**, and expand **Maintenance policy**.

1. Select **Monitor health and send alerts**. For more context, select **Investigate automatically**. Select **Save policy**. Changing the agent's access resets this policy, so review it after changing grants.
2. Check **Servers → History**. Shipmate records new warnings, escalations and recoveries. If you use push notifications, allow routine notifications on that device. Alerts respect quiet hours. Open the dashboard for details.
3. To test without disrupting a service, pause only a read-only test connector for over a minute. Verify an offline alert. Resume the connector and check for a recovery. Monitoring needs Shipmate itself to be running.

Server Doctor uses local rules. It can flag sustained memory or CPU pressure, high load, storage use at configurable thresholds (85% and 95% by default), Unraid disk warnings, memory kills, nonzero exits, failed health checks and rising restart counts. Automatic investigation adds evidence and suggested checks to the event without calling a model. For a deeper review, ask your enabled agent in a normal one-on-one owner chat *“Check tower's recent alerts and our notes. What should I verify before starting media-test?”*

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

Once you have selected a test image and verified a free port, paste in the authorized agent’s chat.

```text
On tower, review a launch of the allowed test image as sm-preview. Use its documented TCP port and publish only on 127.0.0.1:18080. Explain the impact and wait for my approval.
```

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

SSH setting edits require the same exact version evidence plus official bind mount guidance and, on Unraid, the appdata guidance linked above.

Missing guidance, changed document locations, unsupported version formats and failed downloads block changes. Never switch an appliance to the generic Docker setting to work around a failed check. A plan lasts at most five minutes within one chat turn. The connector checks the policy, version and applicable workload identity and state again before acting. Identity is the Docker ID, a Proxmox configuration fingerprint or a TrueNAS app ID, version and state fingerprint. Avoid simultaneous manual edits, particularly guest or app replacement.

## Troubleshooting and rollback

- **No setup command** — Check that the name is unused, the port or HTTPS address is valid and you are signed in as the owner. Choose **Host status only** to skip names. On v0.6.7 leave the list blank with **Read status only**.
- **No checklist** — Select **Find containers automatically** during setup, then run the generated command. Keep the original owner session and terminal open. Check local Docker permissions or the API key’s Docker read permission. Discovery runs during setup only.
- **Offline or no targets** — Run the [address check](#check-the-route-to-shipmate) and the [local connector check](#after-a-reboot) first. A report expires after 45 seconds. Verify the connector is running, clocks agree, file ownership and permissions are correct, the disk is mounted, CLI tools work locally and the origin and port are reachable. Check exact names and native IDs. An invalid token requires re-pairing.
- **Changes blocked** — Check both permission switches, source availability, platform version, online status and target state. Inspect again after a host upgrade. Never substitute the latest release notes for a missing version.
- **Timeout, failed or unknown** — Check the host before doing anything else. Shipmate sends an approved job at most once and waits up to 150 seconds or up to six minutes for updates and rollbacks. A command or native job may still have run. Inspect the workload and native task log. Don't automatically retry.
- **Undo** — Check the [recovery guide](server-recovery.md#test-the-recovery-path) for eligible actions. Reverse a start or stop only if appropriate, with a new approval. A restart, shutdown or redeploy can interrupt users and has no automatic rollback. Restore state from your app backup if needed. For a test launch, stop it and use your native container manager to remove only that verified test container. Check its volumes separately. Remove obsolete diagnostics locally after review.
- **Revoke** — Set the agent to **Off**. For an emergency stop the connector, then choose **Connector details → Disconnect for all agents** to invalidate the token. Already picked-up work may finish. Remove the startup entry and private JSON when decommissioning. After restoring a Shipmate database backup, review restored grants and rotate tokens before restarting connectors.

Treat Shipmate as a trusted administrator when host changes are enabled. The connector enforces its local scope, while Shipmate enforces approvals, maintenance policies and source checks. Protect the app, owner login, proxy, connector files and backups accordingly. Live reports are held in memory. Configuration, operating notes, recent history and automatic attempt times persist in the Shipmate database. Tool results and source excerpts can reach the selected model provider and chat history. Audit records include decisions and change details. Avoid sharing administrative chats.

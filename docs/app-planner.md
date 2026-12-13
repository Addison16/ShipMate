# App planner

Use **Servers → select an online Unraid or Docker Engine host → App planner** (**Apps** on mobile) to plan a new container or review an update. You can research an app with your connector in read-only mode. Checking sources, copying a request and downloading XML make no changes to your server.

Start with [server pairing](server-management.md). Enable **Let agents read public web pages** in Web search settings. Shipmate reads the installed OS or Engine release notes and first-party application guides. For supported apps it queries [GitHub Releases](https://docs.github.com/en/rest/releases/releases) for the requested tag or the publisher’s latest stable release. Requests use fixed public sources, the host release version and an optional numeric app version. Your assigned server and container names, paths, local port selection, logs and keys stay out of these requests.

## Try a new install

1. In the host connector’s private JSON, optionally enable `"checkPorts": true` on the local Docker or Unraid CLI connector. Recheck the JSON and restart the connector. This adds Docker port inventory to each report without sending a list of non-selected container names. Without that inventory, the planner can still flag ports in use by reported targets.
2. Select **New install** and **Podinfo**. Try `sm-podinfo` as a unique name. Choose a host TCP port such as `19898`. Leave **Version** empty to look up the current release, or specify a numeric version such as `6.11.2`. Use only a release you have reviewed.
3. Select **Check installation**. Review the sources and requirements. A release record identifies an upstream version. Confirm that its image tag exists, the publisher and digest are correct, and the architecture supports your host.
4. Check all listeners on the host, including non-Docker services, host-network containers and stopped containers that may reclaim ports. The connector's report is a snapshot of selected or published Docker ports, and port ranges may be incomplete. A competing listener may appear after the check. Also check for non-selected containers, templates or directories with the proposed name.
5. Choose one deployment path below. Confirm the running version and test actual service behavior after setup.

### Review an Unraid template

For eligible new installs, **Download Unraid template** saves a draft named `my-<name>.xml`. The planner requires the exact Unraid release notes, the [Unraid Docker guide](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/managing-and-customizing-containers/), the app guide and an official stable release with notes. A detected port collision or a missing reference blocks export. An incomplete port inventory requires a manual check.

- Read the XML first. It uses bridge networking, no privileged mode and a loopback-only TCP publication in **Extra Parameters**. Check the [Docker port publishing caveat](https://docs.docker.com/engine/network/port-publishing/) for Engine versions before 28.0.0. Keep a firewall in place and verify isolation from a second machine. A LAN client cannot normally reach the host's loopback address.
- Check every proposed path under `/mnt/user/appdata/<name>/`. Use empty, dedicated folders on appropriate storage with permissions for the image's user. Never point a test installation at a production database. The draft does not add the Docker socket, shared media folders, GPU devices, custom commands or credentials.
- Back up your Unraid templates. Copy the reviewed XML into the [user template directory](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/community-applications/) at `/boot/config/plugins/dockerMan/templates-user/` using your normal administrative access. Stop if a file of that name already exists. In **Docker → Add Container**, select the template, enable **Advanced View**, and inspect the generated port, paths, image and required variables before applying. Treat any credentials you enter there as sensitive even if the field is masked.
- A template install stays under Unraid management. To let an agent inspect it, add its exact container name to the connector targets and restart the connector. The template is independent of the separate restricted launch and rollback tools.

### Request a standalone test

For a disposable test on a local CLI connector, allow the exact Podinfo tag in `images`, enable changes and port checks, and grant one agent **Manage with approval**. If **Copy test launch request** appears, paste it into an owner chat with that agent. Review the source links and exact approval before proceeding. This route creates a restricted standalone container without a template or appdata mounts. Avoid stateful apps on this route. See [server recovery](server-recovery.md) before trying a subsequent update.

## Review an update

Choose **Updates**, select an existing container and select **Review release**. Confirm that the suggested profile matches its publisher. Shipmate compares numeric image tags to the selected stable release. A moving tag, digest-only image or missing image leaves the installed version unknown. Verify the actual running version in the app. A matching tag alone cannot prove that the installed image is current.

Read the release notes yourself. The planner flags major version boundaries and searches the selected notes for migration or compatibility warnings. It cannot establish compatibility with all intermediate releases, plugins, database schemas or hardware. Check the intervening releases, take a restorable backup of **data and configuration**, and plan a maintenance window. Stop if references have moved, a provider is rate-limiting requests or a version cannot be verified.

Only eligible standalone launches support an [approved image update](server-recovery.md#update-a-stateless-launch). For an existing template or Compose stack follow the publisher’s native procedure and preserve its current mounts and settings. The planner never generates replacement XML for a reported target.

## Supported profiles

| App and official guide | Primary TCP port | Scope |
| --- | --- | --- |
| [Podinfo](https://github.com/stefanprodan/podinfo) | 9898 | Stateless test, template or restricted CLI trial |
| [Ollama](https://docs.ollama.com/docker) | 11434 | CPU template with model storage. Review GPU access separately. |
| [Jellyfin](https://jellyfin.org/docs/general/installation/container/) | 8096 | Template with cache and configuration. Add media access manually. |
| [Uptime Kuma](https://github.com/louislam/uptime-kuma) | 3001 | Template with persistent local storage |
| [Open WebUI](https://docs.openwebui.com/getting-started/quick-start/) | 8080 | Template with persistent storage. Set a private secret key and configure your model endpoint on the host. |
| [Home Assistant](https://www.home-assistant.io/installation/linux/) | 8123 | Review only. Account for host networking and hardware. |
| [Immich](https://docs.immich.app/install/docker-compose/) | 2283 | Review the full stack and [upgrade guide](https://docs.immich.app/install/upgrading/). Keep the database and library backups together. |
| [Plex](https://github.com/plexinc/pms-docker) | 32400 | Manual review including release channel, server claim and network configuration. No automatic build comparison. |

Shipmate accepts stable numeric versions such as `1.2.3` with no prefix. Jellyfin also accepts two-component releases such as `12.4`. A profile is a reference for planning. It never expands a connector's allowlist or an agent's permissions.

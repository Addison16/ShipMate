# Docker recovery and reviewed updates

[Server management](server-management.md) can keep a local copy of each container's configuration before a change. On a local Docker or Unraid CLI connector you can also undo the last supported change or replace a restricted, stateless Shipmate launch.

> [!WARNING]
> **Keep your regular data backups.** These local snapshots cover container settings only. They exclude databases, appdata, volumes and Unraid templates. Labels and environment variables can contain passwords or API tokens. Keep this folder private.

## Enable private snapshots

1. Start with a working read-only connector and an expendable container. This feature uses the host Docker CLI. Native Unraid API, Proxmox and TrueNAS connections do not create these snapshots.
2. Stop the connector. Choose a persistent local filesystem with Unix permissions and directory locking. Keep this location outside shared folders, container mounts, agent workspaces and public backups. All parent directories must be trusted. Check available disk space. The host needs `realpath`, `mktemp`, `flock` and GNU-style `mv -T`.
3. [Find your connector directory](server-management.md#after-a-reboot). Paste this block in Bash as the same account. At the prompt enter the full trusted directory name, including the hidden `.shipmate-` folder for wizard installs. This creates one new `recovery` folder and prints the path as a JSON field. It leaves existing backups and configuration untouched.

```bash
(
  set -eu
  printf 'Full path to your private connector folder  '
  IFS= read -r dir
  [[ $dir == /* && $(realpath -e -- "$dir") == "$dir" && $(stat -c '%u:%a' -- "$dir") == "$EUID:700" ]] || exit 1
  cd -- "$dir"
  test -f connector.json && test ! -L connector.json || exit 1
  jq -e '(.platform=="unraid" or .platform=="docker") and (has("unraidApi")|not) and (has("backupDir")|not)' connector.json >/dev/null
  umask 077
  mkdir -m 700 recovery
  printf '"backupDir": '
  jq -n --arg value "$dir/recovery" '$value'
)
```

4. Add the printed field inside the top-level JSON object in `connector.json`, with a comma between fields. Use an absolute, canonical path without symlinks or a trailing slash. Open a shell in the same trusted connector directory and check the local report. Verify `backups` is true and the workload list is correct.

```bash
(
  set -o pipefail
  bash ./shipmate-host.sh ./connector.json --check |
    jq -e '{backups, changes, workloads: [.targets[].name]}'
)
```

5. Follow the [owner approval setup](server-management.md#4-allow-one-reviewed-change). When a Docker action runs, the connector writes a mode-600 `*.inspect.json` snapshot and maintains a private `last-*.json` record. A failed snapshot blocks the operation. The connector never executes commands from a saved file.

## Test the recovery path

Ask your authorized agent *“Stop media-test on tower after showing me the expected interruption.”* Check the approval card, then verify the container stopped and a snapshot exists on the host. Ask *“Roll back the last change to media-test on tower.”* The new approval should clearly say it will start the same container. Check the application directly afterward.

| Last change | What a new rollback approval can do |
| --- | --- |
| Started an exited container | Stop that same container if still running |
| Stopped a running container | Start that same container if still exited |
| Updated a restricted Shipmate launch | Switch back to the immediately previous retained container |
| Restart, initial launch, rollback or host diagnostics | No automatic inverse |

There is one recovery point per pairing and container name. A later change can replace it. A rollback consumes it. A new plan is required after a change in the target, version or access policy. Other administrators can still change a workload outside Shipmate. Always confirm the current state before approving.

## Update a stateless launch

Use this only for disposable `sm-` containers launched by this connector. For databases, Unraid template apps, or anything with mounts or writable state you need to preserve, use the application's own backup and migration instructions.

1. Read the publisher's release notes. Check migration requirements, resource limits, supported architecture, default command and rollback compatibility. Add **both** exact image references to the local `images` list. Shipmate needs numeric release tags from the same supported Docker Hub repository, a newer version in the same major series and verified official release notes. Digest-only references and major upgrades require manual review. Check the publisher's digest separately. The connector pulls only if missing, so changing a tag in the registry does not refresh a cached local image.
2. Recheck and restart the connector. Ask *“Update sm-preview on tower to the new allowlisted image. Show me both versions and what happens if startup fails.”* Verify the image and maintenance window before approving.
3. The connector [creates](https://docs.docker.com/reference/cli/docker/container/create/) a stopped candidate, checks ownership, restrictions and the single optional loopback TCP mapping, then [stops](https://docs.docker.com/reference/cli/docker/container/stop/) and [renames](https://docs.docker.com/reference/cli/docker/container/rename/) the old container by ID. It [starts](https://docs.docker.com/reference/cli/docker/container/start/) the candidate under the original name. The original remains stopped with a `shipmate-held-` prefix. Docker can allocate disk space or anonymous volumes during creation even if the candidate is subsequently rejected.
4. Startup checks require the container to stay running through an initial poll. If it has a [Docker health check](https://docs.docker.com/reference/dockerfile/#healthcheck), Shipmate allows about 75 seconds for a healthy result. A slow-starting image may fail this check. Shipmate attempts to restore the original automatically if initial startup fails. **Test the real service.** A running process alone cannot confirm application health.
5. If a later test fails, request rollback before making another change. Keep both image references authorized and the held container intact. Rollback verifies the original identity, connector label, restrictive settings and port mapping. It does not copy files between revisions.

## If the outcome is uncertain

Stop further requests. Check the host's Docker interface, service reachability and [container IDs](https://docs.docker.com/reference/cli/docker/container/inspect/). A connector interruption, a name conflict or a daemon outage can require manual recovery. Compare the local pre-change snapshot with the live container **privately**. An inactive candidate can have a `shipmate-ready-` name. Avoid running two versions against the same data. Resolve any uncertainty in the native admin interface before re-enabling maintenance.

The connector never deletes retained containers, snapshots, images or volumes. Monitor disk use and review old items locally after verifying a successful upgrade and your separate data backups. Removing a held revision can invalidate rollback. To disable local recovery, disable any automatic restarts that depend on it, stop the connector, remove the `backupDir` field and restart after a local check.

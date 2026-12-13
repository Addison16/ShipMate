# Connect through the native Unraid API

Use this option to monitor Unraid from a trusted Linux machine without granting access to the Docker socket, SSH or your shares. A small connector on that machine reads Unraid's GraphQL API and sends a filtered report to Shipmate. It can also relay approved start, stop and, on compatible versions, restart requests. **Start read-only with one test container.**

Unraid includes [the API](https://docs.unraid.net/API/) in OS 7.2 and newer. On older releases, check Unraid's guidance on API availability first. The API has its own version. The adapter supports compatible schemas and expects a stable numeric OS version. It never switches to local Docker if the API fails.

| Use case | Connector mode |
| --- | --- |
| Inspect Unraid and selected containers from another Linux machine | Native API mode described here |
| Read restricted log signatures, save local configuration backups, capture diagnostics or launch containers | [Host connector on Unraid](server-management.md) |

Native mode doesn't support automatic restarts, image changes, local backups, rollback, log analysis or diagnostics. Start, stop and restart require owner approval. Do not run two connectors with the same Shipmate token.

## Guided installation

Open **Servers → Connect a server** and choose **Unraid → Native Unraid API**. Enter your Unraid HTTPS address and the location of Shipmate relative to the Linux relay. Start with read-only access. [Run the wizard command](server-management.md#connect-with-the-wizard) on the relay. At the second hidden prompt, check the destination and enter a dedicated key with the permissions below. The installer saves both credentials privately on the relay. If you used the wizard, skip the manual file steps.

## Pair the connector

1. For manual installation, follow [the pairing instructions](server-management.md#1-pair-one-server) to create an **Unraid** connector in Shipmate. Choose **Native Unraid API**. Leave access **Off**. Keep the generated JSON private.
2. On the Linux machine, use an unprivileged account and a new private directory owned by that account. Install the same prerequisites as the host connector, including Bash, curl, jq and standard Linux utilities. Docker is unnecessary.
3. Review and save [shipmate-host.sh](../deploy/hosts/shipmate-host.sh) and [unraid-api.sh](../deploy/hosts/unraid-api.sh) from the **same release or commit** as Shipmate. Put the two files side by side in the private directory. Keep that directory outside all shared paths and agent workspaces.
4. In Unraid, open **Settings → Management Access → API Keys**. Create a dedicated key using [Unraid's instructions](https://docs.unraid.net/API/how-to-use-the-api/). The connector sends it in the `x-api-key` header. It doesn't need an administrator role, your Unraid password or a GraphQL sandbox.

| Unraid permission | Why grant it |
| --- | --- |
| `INFO` · `READ_ANY` | OS and API versions, uptime, memory and CPU |
| `DOCKER` · `READ_ANY` | Required for selected container names, states, images and published ports. Omit with an empty target list. |
| `ARRAY` and `VARS` · `READ_ANY` | Optional. Set `unraidApi.array` to `true` for array capacity and missing, disabled or invalid disk counts. |
| `DOCKER` · `UPDATE_ANY` | Only when you are ready for approved changes. Leave off initially. |

**Protect the API key.** Unraid's Docker permissions can apply to all containers. The connector filters exact primary names locally. An attacker with the key could use its permissions directly. Keep both credentials out of chat, command history, container settings and version control.

## Store both credentials locally

From the private directory, save only the 64-character hexadecimal Unraid key in `unraid.key` using a local editor. Store the Shipmate token in `connector.json`. These are separate credentials.

```bash
umask 077
nano unraid.key
nano connector.json
chmod 600 unraid.key connector.json shipmate-host.sh unraid-api.sh
```

Keep the generated Shipmate connection fields and add the `unraidApi` object shown below. Replace the example URLs, absolute key file path and container name. Keep the generated Shipmate token in `token`. The key file and adapter must be owned by the account running the connector. Use regular files, without symlinks.

```json
{
  "url": "https://shipmate.example.com",
  "token": "KEEP-THE-GENERATED-SHIPMATE-TOKEN-HERE",
  "platform": "unraid",
  "changes": false,
  "targets": ["media-test"],
  "images": [],
  "diagnostics": false,
  "unraidApi": {
    "url": "https://tower.example.com/graphql",
    "keyFile": "/home/shipmate-connector/tower/unraid.key",
    "array": false
  }
}
```

The top-level URL is the Shipmate origin. The nested URL must point directly to Unraid's `/graphql` endpoint. Use trusted HTTPS on your private network. HTTP is accepted only for `127.0.0.1` on the same machine. Never expose Unraid publicly to make this work. The connector rejects redirects and does not disable TLS verification.

## Verify before enabling changes

Run these one at a time. Stop if the output differs from Unraid's WebGUI.

```bash
bash ./shipmate-host.sh ./connector.json --check
bash ./shipmate-host.sh ./connector.json --once
bash ./shipmate-host.sh ./connector.json
```

- **Check** reads Unraid, prints a local report and sends nothing to Shipmate. Confirm `native: true`, `changes: false`, the OS version and only your listed containers. The output includes container IDs. Keep it private.
- **Once** sends a report to Shipmate. With changes enabled it can also execute an approved job. The last command polls continuously. Stop it with Ctrl+C.
- Set the intended agent to **Inspect only** and compare its report with Unraid. The reported disk percentage covers array data disks when array reporting is enabled. Unavailable metrics remain unknown. No monitoring data comes from the machine running the connector itself.

For changes, stop the connector, review backups and dependencies, enable `DOCKER` · `UPDATE_ANY` on the dedicated key, set `changes` to `true` and restart. Grant **Manage with approval** to only the intended agent. Test a decline first. Verify the server, exact container, release notes and action in each approval. Check the native dashboard after each operation. For restart, the [native Docker restart mutation](https://github.com/unraid/api/commit/b58120ca1ef484b68d81dffd72d5a307fefca24f) requires Unraid **API 4.36.0 or newer**. Earlier or unrecognized API versions cannot restart through this adapter. The connector never substitutes a sequence of stops and starts.

## Troubleshooting and removal

- **No report** — Check the two URLs, API key format, ownership, file permissions and exact resource grants. If array data is unnecessary, set `array` to `false`. Inspect your installed [API schema](https://docs.unraid.net/API/how-to-use-the-api/) for compatibility.
- **Missing workload** — Use the exact primary Docker name without a leading slash. The adapter ignores aliases, unknown names and unrelated workloads.
- **Failed or uncertain result** — Verify container status in Unraid before deciding how to proceed. A disconnected request may already have taken effect. Don't retry blindly.
- **Rotate or revoke** — Stop the connector. Revoke the Unraid API key in Unraid and disconnect the server in Shipmate to retire both credentials. Re-pair and restart after updating the private files.

The [adapter](../deploy/hosts/unraid-api.sh) uses the official [GraphQL schema](https://github.com/unraid/api/blob/v4.37.13/api/generated-schema.graphql) and [Docker mutations](https://github.com/unraid/api/blob/v4.37.13/api/src/unraid-api/graph/resolvers/docker/docker.mutations.resolver.ts). It was tested with a simulated server and schema checks. Verify on a test workload before production use.

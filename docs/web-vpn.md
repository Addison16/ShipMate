# Web VPN

Web VPN is optional and starts off. An owner can route Shipmate’s browser, search and
page reader through a separate VPN for every agent or just the agents they choose.

## Set up the worker

Use a Linux Docker host with Compose v2.17 or later, access to `/dev/net/tun`, and a
VPN account supported by [Gluetun](https://github.com/qdm12/gluetun-wiki/tree/main/setup/providers).
Shipmate needs the Docker CLI and permission to run `docker exec` on the same daemon
as the worker. The standard Shipmate image includes the CLI. Docker socket access
gives the app control of the host. Only grant it to a trusted deployment.

1. Check out the Shipmate release you run (v0.6.34 or later) on the Docker host.
   The add-on lives in [deploy/web-vpn](../deploy/web-vpn). Run these commands there.

   ```sh
   cd deploy/web-vpn
   umask 077
   cp -n vpn.env.example vpn.env
   chmod 600 vpn.env
   ```

2. Edit `vpn.env` privately. The example uses Private Internet Access with OpenVPN.
   For other providers, follow their Gluetun instructions. Use the default tunnel
   interface `tun0`, IPv4, Gluetun DNS and its firewall. Keep outbound subnet
   exceptions empty. Only the gateway receives this file. Docker administrators
   can inspect environment variables. For file-based secrets, mount them only
   on the gateway and use the provider's Gluetun secret-file settings.
   Keep credentials out of chat, commits and shared logs.

3. Build and start the add-on. Match the image tag to your Shipmate server.

   ```sh
   export SHIPMATE_IMAGE=ghcr.io/addison16/shipmate:0.6.34
   docker compose up -d --build
   docker compose ps
   ```

   The gateway should be healthy with search and worker running. The worker
   requires Gluetun’s resolver at `127.0.0.1` as its only nameserver. There are no
   published ports. The fixed worker name supports one such stack per daemon.
   Keep the Compose files, including `search.sh`, on the host.

4. As the owner, open **Settings → General → Web VPN** and click **Test VPN**.
   The test checks the tunnel interface, Gluetun health, the private search
   service and an HTTPS page read from `example.com`. It does not measure anonymity,
   identify your VPN provider or change the saved selection.
5. Choose **All agents** to include agents added later, or **Selected agents** and
   check individual names. Save. Changes apply on the next turn. Let any running
   tasks finish first if their current route matters.

## What travels through the tunnel

| Traffic | Route for a selected agent |
| --- | --- |
| Shipmate web search, including automatic research | A dedicated SearXNG instance inside the tunnel |
| Shipmate page reads, including research and PDF text | The worker resolves and fetches the public URL, applying Shipmate's usual address and redirect checks |
| Assigned Browser, Fetch and Web search catalog tools on supported engines | Tool processes run inside the worker. Browser profiles are temporary |
| Model API requests, local inference, terminal commands, custom tools, connectors and administrative lookups | Existing routes |

The settings above Web VPN still control whether the built-in search and page
reader are available. The regular search provider and **Test search** remain
separate. The worker uses its own search instance so its upstream queries go
through the tunnel. It receives no main search API key, crew folder, database,
VPN credentials or Docker socket. Browser files stay inside the temporary worker.

Routing grants no extra tools. The engine and agent must already support the tool.
Shipmate disables native Claude Code web search and fetch and Codex CLI search
for protected turns. Other provider-hosted tools, arbitrary commands and custom
servers can still use separate network paths. This is tool routing. It does not isolate an entire agent. Search engines,
destination sites and your VPN provider may still record activity.

## Verify, update or stop

- Try a public page read and a search from a selected agent. If it has Browser,
  try a browser navigation too. To compare routes, use an IP-check page you
  trust from the worker and your ordinary connection. Avoid sharing the results.
- When the gateway is unavailable, protected web requests fail without retrying
  directly. Check `docker compose ps`, check the gateway logs privately, then
  run **Test VPN** again. A search engine may still rate-limit a working VPN.
- For upgrades, check out the matching release and set `SHIPMATE_IMAGE` to the
  new tag. Run `docker compose build --pull worker` and then
  `docker compose up -d --force-recreate` in the add-on directory. Recreate all
  three together after replacing the gateway so they share its network.
- To return every agent to its original route, save **Off** and allow current
  turns to finish before running `docker compose down` in the add-on directory.
  Stopping the stack alone leaves protected agents unable to use these tools.

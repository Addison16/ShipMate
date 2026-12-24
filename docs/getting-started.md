# Getting started with Shipmate

[One-container install](../README.md#one-docker-container) · [Bundled Ollama](#install-with-ollama) ·
[Existing server](#connect-an-existing-model-server) · [Remote access](#access-from-another-device) ·
[Connect a server](server-management.md#connect-with-the-wizard) · [Updates](#update-shipmate) · [Troubleshooting](#troubleshooting)

The single-container install includes the database. The Compose install below runs a separate
Postgres container and can also run Ollama. **Pick one install.** Starting both creates two
different sets of data, and both try to use port 3000. To switch later, follow the
[backup and restore steps](configuration.md#the-database).

**Already running Shipmate on a server?** To let an agent inspect workloads, [choose the host terminal and copy the commands](server-management.md#connect-with-the-wizard). Keep the existing data volume. [Server management](server-management.md#folders-and-permissions) needs no new host mounts in the app.

## Install with Ollama

This path uses Docker with the Compose plugin. The first download needs internet access.
The default starter model is `qwen3:4b` (about 2.5 GB). Allow about 4 GB of free memory
for the model in addition to the app and database. A CPU works. For an NVIDIA GPU, follow
the [GPU instructions](local-models.md#gpu) before starting.

1. Create a new folder. Save [docker-compose.yml](../docker-compose.yml) in it with that
   exact name. From a shell with curl, you can also download it this way.

   ```sh
   mkdir shipmate
   cd shipmate
   curl -fsSLO https://raw.githubusercontent.com/Addison16/ShipMate/main/docker-compose.yml
   ```

2. **Review the file before starting.** For a first install on your computer, change
   `"3000:3000"` to `"127.0.0.1:3000:3000"` and remove the line
   `- /var/run/docker.sock:/var/run/docker.sock`. The stock file publishes the port on all
   interfaces and gives Shipmate access to the [Docker daemon](https://docs.docker.com/engine/security/).
   That access can allow control of the host. You can connect a [sandbox host](shipyard.md#sandboxes-without-the-docker-socket)
   later if you need Projects. Chat, documents, and Ollama work without the socket.
3. In that folder, start the prebuilt images and follow the model download.

   ```sh
   docker compose --profile local-ai up -d --no-build --pull always
   docker compose --profile local-ai logs -f ollama-pull
   ```

   The download container exits after a successful pull. If the log view stays open,
   press **Ctrl+C** to leave it. Shipmate and Ollama keep running. For Compose without
   Ollama, use `docker compose up -d --no-build --pull always` instead.
4. Open [localhost:3000](http://localhost:3000) on the Docker host. Create the owner
   account before making the site available to anyone else. At **Connect an AI model**,
   pick **Run it here** and **Use this model**. If you finished setup earlier, open
   **Settings → Models and providers** and find the local model card.
5. [Try a chat](../README.md#your-first-chat). For one GPU, the default **Auto** setting
   can run the planning, answer, and review calls one at a time. See
   [local reasoning](local-models.md#planning-and-checking-answers) for which chats qualify.

Keep your Compose file and use the same project folder for updates. The volumes hold the
app data (`shipmate-data`), database (`shipmate-db`), and downloaded models (`ollama-models`).
Docker Compose normally prefixes their names with the project name.

## Connect an existing model server

If your model is already running, start with the [one-container install](../README.md#one-docker-container).
You can skip the model step in the wizard and return to it under **Settings → Models and providers**.

1. For Ollama, use the local model card and enter the server address, for example
   `http://host.docker.internal:11434` on Docker Desktop. For another server, choose
   **Add a provider** and **Any OpenAI-compatible server**. Use its API base URL, for
   example `http://host.docker.internal:1234/v1`. Replace the port with the one your server uses.
2. For a custom provider, enter an API key if required and select **Add provider**.
   Use **Probe models** or enter the exact model IDs, one per line, then **Save models**.
3. In **Settings → Models and cost → Default and local models**, choose the default model and save. An agent with its own
   explicit model keeps using that choice. Change it on the agent's **Settings** tab.
4. Try a short text reply, then ask it to create a list. If the first works and the second
   fails, check tool support and the agent's permissions.

Inside a Docker container, `localhost` points to that container. On Linux you can add
`--add-host=host.docker.internal:host-gateway` before the image name in the Docker command
or use a reachable private address. The model server must accept connections from Shipmate.
Keep its API restricted to trusted clients. For two containers on one Docker network,
use the service name, such as `http://ollama:11434`.

## Access from another device

The quick start keeps the first owner setup local to the Docker host. If that host is a
remote server with SSH, run this on your **own computer**, replacing the login and hostname.

```sh
ssh -N -L 3000:127.0.0.1:3000 you@your-server
```

Keep the SSH session open and visit [localhost:3000](http://localhost:3000) on your computer.
For ongoing access from a phone or other devices, use an [HTTPS reverse proxy](reverse-proxy.md).
Set `SHIPMATE_URL` to the exact address you open, and enable WebSockets. A proxy running in
another container can reach Shipmate over a shared Docker network.

On your phone, open the HTTPS address and choose **Add to Home Screen** or **Install app**.
Enable **Settings → Notifications → Turn on for this device** if you want alerts.

## Update Shipmate

First create a backup under **Settings → Backups** and keep a copy outside the container.
Keep any custom `SHIPMATE_SECRET` safe. Database migrations run at startup.

### Single container

For the exact [quick start](../README.md#one-docker-container), pull the image first,
then replace the container. If you customized your install, repeat your original run command
with the same volume, ports, environment variables, and network settings.

```sh
docker pull ghcr.io/addison16/shipmate:latest
docker stop shipmate
docker rm shipmate
docker run -d --name shipmate --restart unless-stopped -p 127.0.0.1:3000:3000 -v shipmate-data:/data ghcr.io/addison16/shipmate:latest
```

### Docker Compose

From your original project folder, update just Shipmate.

```sh
docker compose pull shipmate
docker compose up -d --no-build shipmate
```

Keep your volumes. Avoid `docker compose down -v`, which removes them. Open
[Health and updates](health-and-updates.md) and confirm that the new version is running
and your chats are present.

## Troubleshooting

| What you see | What to check |
| --- | --- |
| The page won't open | Check `docker ps -a` and `docker logs --tail 100 shipmate`. With Compose use `docker compose ps -a` and `docker compose logs --tail 100 shipmate`. Try [the health endpoint](http://localhost:3000/healthz) on the host. |
| Port 3000 is busy | Change the mapping to `127.0.0.1:3001:3000` and set `SHIPMATE_URL=http://localhost:3001`. For Docker run, add `-e SHIPMATE_URL=http://localhost:3001` before the image name. Open the new address. |
| Ollama has no models | Run `docker compose --profile local-ai exec ollama ollama list`. Check the download logs above and the server address on the local model card. |
| A chat is taking a while | Check the current step and any pending approval card. With local reasoning, a complex request can take up to four extra model calls. [Compare the modes](local-models.md#planning-and-checking-answers). |
| An OpenRouter model is missing | Check the key, model filters, and monthly limit under **Settings → OpenRouter**. A free route can be rate limited or temporarily unavailable. |
| A feature is missing | Compare [your version](health-and-updates.md) with the [changelog](../CHANGELOG.md). Project sandboxes need a configured engine. One-click updates need Docker access. |
| Chat shows no live updates behind a proxy | Enable WebSocket forwarding for `/api/ws` and confirm [proxy settings](reverse-proxy.md). |

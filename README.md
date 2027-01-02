# Shipmate

**A self-hosted AI assistant for your home, work, and GitHub projects.** Chat with one
Assistant or give different agents their own models, tools, and jobs. Run a local model on
your own hardware, connect a cloud provider, or use both on the same server.

[Install](#quick-start) · [Connect a model](#connect-a-model) · [Try it](#your-first-chat) · [Features](#what-it-does) · [Connect a server](docs/server-management.md#connect-with-the-wizard) · [User guide](docs/README.md) · [Updates](#versions-and-updates)

> This page follows `main`. The [stable Docker image](#versions-and-updates) can be a few
> changes behind. Check the [changelog](CHANGELOG.md) for unreleased features.

## Quick start

Choose **one** installation path. Have Docker running with Linux containers enabled.

| If you want to… | Start here |
| --- | --- |
| Use an API key, a supported plan, or a model server you already run | [One Docker container](#one-docker-container) |
| Run a local model without an API key | [Docker Compose with Ollama](docs/getting-started.md#install-with-ollama) |
| Install on a NAS | [Unraid](deploy/unraid/README.md) or [TrueNAS SCALE](deploy/truenas/README.md) |
| Connect an existing server to an agent | [Unraid commands](docs/server-management.md#shipmate-runs-on-this-unraid-server) · [Other platforms](docs/server-management.md#connect-with-the-wizard) · [Required access](docs/server-management.md#folders-and-permissions) |
| Work on Shipmate's source code | [Development setup](#develop) |

### One Docker container

Paste this single line into a terminal or PowerShell on the computer running Docker.

```sh
docker run -d --name shipmate --restart unless-stopped -p 127.0.0.1:3000:3000 -v shipmate-data:/data ghcr.io/addison16/shipmate:latest
```

Open [localhost:3000](http://localhost:3000) **on that computer** and create the first
owner account. This starts Shipmate with its built-in database. The `shipmate-data` volume
keeps your settings, chats, and files when you replace the container.

This command binds to the host's loopback address and leaves out the Docker socket.
For a remote server, phone access, project sandboxes, or a different port, see the
[setup guide](docs/getting-started.md#access-from-another-device).

## Connect a model

In **Connect an AI model**, pick one way to start. You can add more later in
**Settings → Models and providers**. Shipmate needs a connected model to answer.

| What you have | What to choose |
| --- | --- |
| Bundled Ollama | **Run it here** → **Use this model** after the download finishes |
| A running Ollama, LM Studio, llama.cpp, vLLM, or another compatible server | [Connect an existing model server](docs/getting-started.md#connect-an-existing-model-server) using its address and model ID |
| An OpenRouter key | **API key** → **OpenRouter**. Choose `openrouter/free` to let the free router pick a model, or select a specific model. [Routing and limits](docs/models-and-engines.md#openrouter) |
| An OpenAI, Anthropic, Google, or xAI key | **API key** → your provider. Check [usage and spending caps](docs/usage-and-costs.md) before sharing access. |
| A subscription or CLI login | **ChatGPT plan** or **Claude subscription** during setup. See [supported sign-ins](docs/models-and-engines.md#signing-in-to-a-plan) for Codex, Cursor, and Gemini CLI. |

Select a default model in **Settings → General**. Pick one with tool support if you want
the Assistant to search, read files, update lists, or hand off work.

**Check permissions before adding integrations.** The Assistant starts with
[Full access](docs/agents.md#full-access) on the OpenCode and Claude Code engines. It can
run its own tools without asking first. Turn that off in the Assistant's **Settings**
to choose its tools and approvals individually.

## Your first chat

Open **Chat**, choose **Assistant**, and try one of these.

| Try this | What to look for |
| --- | --- |
| “Make a three-item checklist for a weekend trip.” | A reply confirms your model connection. |
| “Create a list called Weekend trip and add a charger, water bottle, and raincoat.” | Open **Lists** to check what changed. |
| “Find the start time in Workshop.pdf. Give me the PDF page and quote the line.” | First upload the file under **Settings → Documents**. Check the answer against the cited page. |
| “Every Friday at 4 PM, remind me to review my open tasks.” | Check the schedule in **Routines** and turn on [notifications](docs/phone.md#push-notifications) for your device. |

### Follow a reply

The [live status](docs/chat.md#while-you-wait) shows what an agent is doing. For example,
while a local model checks the workshop guide, you might see the following.

> **Assistant** · Reviewing the answer · 8s
>
> Memory checked · Documents searched

When you use OpenRouter, look under the agent's name for the model and the route.
In the example `demo/atlas:free via openrouter/free`, the first ID is the model that
answered. The router can choose a different one for the next message.

## What it does

| Feature | How to use it |
| --- | --- |
| Mobile navigation | Swipe right from the left edge for the menu and left to close it. Use **Edit shortcuts** or **Settings → Mobile navigation** to arrange up to six tabs, choose labels and keep the bar in chats. Select **Save changes**. |
| [Chat and files](docs/chat.md) | Attach photos and PDFs, queue follow-ups, edit or retry messages, save prompts, import chats, or share a read-only snapshot. |
| [Local reasoning](docs/local-models.md#planning-and-checking-answers) | Start with one model. Auto narrows tools by task, tracks steps, checks manual readings and reviews supported photos and files. Choose a second reviewer or a free OpenRouter route if you want one. |
| [Memory](docs/local-models.md#learning-from-confirmed-fixes) | Reply **That worked** directly after an eligible local answer to save a confirmed fix. Inspect or delete it in the agent's Memory. |
| [Research](docs/documents-and-web-search.md) | Search saved manuals and public pages, read searchable PDFs, and ask for page references. |
| [Agents](docs/agents.md) and [background tasks](docs/background-tasks.md) | Add a starter agent, give it a model, skills, and tools, then hand it a job. Follow its task card while you keep chatting. |
| [Servers dashboard](docs/server-management.md) | Inspect Unraid, Docker, Proxmox VE and TrueNAS Apps. Review Server Doctor findings, protect workloads and set [alerts and recovery policies](docs/server-management.md#monitoring-and-automatic-recovery) per agent. [Connect with the wizard](docs/server-management.md#connect-with-the-wizard) using a host command and a one-time code. Pick containers, guests or apps from a checklist and [share files from selected locations](docs/server-management.md#share-a-file-temporarily). |
| [Container controls](docs/server-management.md#server-charts-and-container-controls) | Add workloads, graph CPU, GPU, memory and disk use, view opt-in logs and review start, stop or restart requests. [Send Discord alerts](docs/server-management.md#discord-alerts). |
| [Server monitoring](docs/server-monitoring.md) | Investigate alerts with an authorized agent, check prior repairs and verify recovery. Add local sensors, maintenance windows, weekly Discord summaries or a separate watchdog. |
| [Server tasks in chat](docs/server-management.md#server-tasks-in-chat) | Ask for platform-specific installation guidance, a Docker release check, a repair or a recovery plan. Review new containers, a host script or a [proxy destination change](docs/server-management.md#change-a-proxy-destination) before approving it once. |
| [Optional SSH repairs](docs/server-management.md#optional-ssh-repairs) | Discover Docker containers on Unraid and Linux and [save monitoring selections](docs/server-management.md#save-containers-over-ssh) in the dashboard. Approve agent requests to control workloads and edit selected JSON settings. |
| [Server files](docs/server-management.md#share-a-file-temporarily) | Browse a dedicated read-only folder and create revocable links to individual files for an hour, a day or a week. |
| [Docker app planner](docs/app-planner.md) | Check releases and ports, download Unraid templates and review [rollback options](docs/server-recovery.md). Choose [native Unraid API access](docs/unraid-api.md) for remote monitoring. |
| [Lists and routines](docs/routines-and-lists.md) | Manage shared lists, build a daily briefing, or run jobs on a schedule or trigger. |
| [Projects](docs/shipyard.md) | Work on a local project or connect GitHub. Assign an issue, follow a draft pull request through CI, and optionally have a second agent review it. You decide when to merge. |
| [Phone and voice](docs/phone.md) | Add Shipmate to your home screen, talk hands-free, and respond to approval requests from notifications. |
| [Integrations](docs/discord-telegram-slack.md) | Chat through Discord, Telegram, or Slack. Connect [Google Workspace](docs/google-workspace.md), [MCP tools](docs/agents.md#tools-mcp-servers-and-skills), [Siri Shortcuts, or Home Assistant](docs/other-apps.md). |
| [Apps in chat](docs/chat-apps.md) | Ask for a calculator, tracker, or small game and open it in the reply. Share an app with its own link and [bookmark icon](docs/chat-apps.md#bookmark-and-home-screen-icons). |
| [Accounts](docs/accounts-and-security.md) and [costs](docs/usage-and-costs.md) | Give people separate logins, start group or private chats, set caps, configure two-step sign-in, and back up the instance. |
| [Customization](docs/custom-themes.md) | Change themes, add [agent pets](docs/pets.md), or switch from Assistant, Agents, and Chat to Captain, Crew, and Bridge. |

### Running just one local model?

[Compare Auto and Off with your own model](docs/local-models.md#benchmarking-a-local-model) using synthetic manuals and arithmetic tasks.


Leave **Local reasoning** on **Auto** and **Reviewer for local chats** on **Same model · fresh
context**. Eligible text chats on Ollama or OpenAI-compatible servers can plan, answer, and
review in sequence. For [one function](docs/local-models.md#completing-one-function), Auto
can skip planning and check the returned code for syntax errors locally.
A second GPU is optional. Check important claims against the source.

A [cloud reviewer](docs/local-models.md#choosing-a-reviewer) is opt-in. It receives the
request, draft, and selected evidence. For local-only use, also check backup models,
web search, and any external tools you connect.

## Optional Web VPN

Route browser sessions, web searches and page reads through a VPN for all agents or a
selection. [Set up the Docker worker](docs/web-vpn.md), then choose **Settings → General →
Web VPN**. Model connections and other tools keep their usual routes.

## Versions and updates

- `:latest` tracks stable releases. To pin a version, take a [release tag](https://github.com/Addison16/ShipMate/tags)
  and drop the leading `v` for the Docker tag. Images are built for Linux AMD64 and ARM64.
- `:edge` follows successful builds of `main`. Features in [Unreleased](CHANGELOG.md#unreleased)
  can appear here before the next stable tag. For example, [v0.5.8](https://github.com/Addison16/ShipMate/tree/v0.5.8)
  predates live activity and model labels. It starts with **Learn confirmed solutions** off.
  This revision defaults to on and respects saved choices.
- Before updating, save a backup. [Follow the steps for your install](docs/getting-started.md#update-shipmate)
  to replace the container and reuse your data. [Health and updates](docs/health-and-updates.md)
  can also update supported installations.

## Docs

[All guides](docs/README.md) · [Troubleshooting](docs/getting-started.md#troubleshooting) ·
[Configuration](docs/configuration.md) · [Reverse proxies](docs/reverse-proxy.md) ·
[Sandbox options](docs/vm-sandboxes.md) · [Backup models](docs/models-and-engines.md#backup-models)

## Develop

From a fresh clone with Node.js 22, pnpm 10.28.0, and Docker Compose, run these commands
in a POSIX shell. The development database uses port 5432.

```sh
pnpm install --frozen-lockfile
docker compose -f docker-compose.dev.yml up -d
export DATABASE_URL=postgres://shipmate:shipmate@localhost:5432/shipmate
export SHIPMATE_DATA_DIR="$PWD/data"
export SHIPMATE_URL=http://localhost:5173
pnpm dev
```

Open [localhost:5173](http://localhost:5173). Vite proxies requests to the server on port 3000.
The server applies migrations on startup. See [.env.example](.env.example) for optional settings.
Run `pnpm check` and `pnpm typecheck` before contributing. Server integration tests **wipe**
`TEST_DATABASE_URL`, so only use a disposable database for them.

[OpenCode](https://github.com/anomalyco/opencode) runs the default agent loop inside Shipmate. See [models and engines](docs/models-and-engines.md).

## License

This revision is licensed under the [Apache License, Version 2.0](LICENSE). See
[NOTICE](NOTICE) and the [contributor agreement](CONTRIBUTING.md). For an older release,
check the license included with that tag.

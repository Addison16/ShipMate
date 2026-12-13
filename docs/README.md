# Shipmate user guide

New here? [Choose an install](../README.md#quick-start), [connect a model](../README.md#connect-a-model),
and [send your first message](../README.md#your-first-chat). The
[setup guide](getting-started.md) covers Ollama, existing model servers, remote access,
updates, and troubleshooting.

The app's words depend on your style. The plain style (the default) says Assistant, Agents,
Chat, Routines and Projects; the ship style says Captain, Crew, Bridge, Watches and Shipyard.
These docs use the plain words.

## Connect a server

Already installed? [Choose your terminal](server-management.md#connect-with-the-wizard), [copy container names](server-management.md#copy-container-names) or [check the folder mappings](server-management.md#folders-and-permissions). For an existing connector, [check the route](server-management.md#check-the-route-to-shipmate) or [find its private directory](server-management.md#after-a-reboot).

## Using Shipmate

- [chat.md](chat.md): everything you can do in a chat: files, voice, private and group chats,
  share links, saved prompts, importing from ChatGPT and Claude. See [live activity](chat.md#while-you-wait)
  for the current step and the model behind an OpenRouter reply.
- [agents.md](agents.md): the Assistant and the agents it hands work to: starter agents,
  settings, memory, tools, MCP servers, skills, questions and approvals, helper agents.
- [Server management](server-management.md) covers per-agent access, read-only pairing, official
  documentation checks, Server Doctor, alerts and maintenance policies for Unraid, Docker,
  Proxmox VE and TrueNAS Apps. See [native Unraid API setup](unraid-api.md),
  [app planning and templates](app-planner.md) and [Docker recovery](server-recovery.md).
- [background-tasks.md](background-tasks.md): how the Assistant hands jobs over, keeps
  chatting, and reports back.
- [chat-apps.md](chat-apps.md): apps, games and trackers that run in a chat, and giving them
  their own link.
- [routines-and-lists.md](routines-and-lists.md): routines, reminders, the daily briefing,
  lists and household profiles.
- [documents-and-web-search.md](documents-and-web-search.md): the document library and
  built-in web search.
- [phone.md](phone.md): installing the app, push notifications, approvals from the phone,
  photos and voice.
- [discord-telegram-slack.md](discord-telegram-slack.md): talk to your agents from Discord,
  Telegram and Slack.
- [custom-themes.md](custom-themes.md): build your own look, words and agent voice with your AI.
- [pets.md](pets.md): optional little creatures for your agents.
- [shipyard.md](shipyard.md): Projects (the Shipyard): issue-to-PR jobs, the reviewer, GitHub
  webhooks and sandboxes.
- [vm-sandboxes.md](vm-sandboxes.md): run each project's sandbox in its own small VM (Kata, or
  Docker Sandboxes, experimental).
- [other-apps.md](other-apps.md): keys so Siri Shortcuts, Home Assistant or a script can
  message an agent.

## AI and cost

- [models-and-engines.md](models-and-engines.md): API keys, local models, ChatGPT, Claude,
  Cursor and Gemini plans, the five engines, OpenRouter, context size and pictures.
- [Local models](local-models.md) covers Ollama, task planning, model selection, answer review,
  research, and learning from confirmed fixes.
- [usage-and-costs.md](usage-and-costs.md): usage limits, costs and spending caps.
- [google-workspace.md](google-workspace.md): connect Gmail, Calendar and Drive.

## Running it

- [configuration.md](configuration.md): every environment variable, and what lives in `/data`.
- [reverse-proxy.md](reverse-proxy.md): Nginx Proxy Manager, SWAG, Traefik, Caddy, nginx and
  Cloudflare Tunnel in front of Shipmate.
- [accounts-and-security.md](accounts-and-security.md): people and roles, sign-in codes,
  single sign-on, backups and restore, the web terminal.
- [health-and-updates.md](health-and-updates.md): the Health page, release checks and
  one-click updates.
- [Unraid install guide](../deploy/unraid/README.md) and
  [TrueNAS SCALE guide](../deploy/truenas/README.md).

## For developers

- [BUILD_PLAN.md](BUILD_PLAN.md): architecture, decisions and the original build phases.
- [CHANGELOG.md](../CHANGELOG.md): what changed in each release.

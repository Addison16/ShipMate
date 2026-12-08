# Shipmate

**Ship your own AI helper.** Shipmate is a self-hosted AI assistant for your home and your work
that runs in one Docker container. You chat with one main **Assistant**, and it hands jobs to
**agents** you can shape yourself: a meal planner, a bill tracker, a researcher, a coder that
works on your GitHub projects. Use it from the web app on your phone or computer, or from
Discord, Telegram and Slack.

It runs on the AI you already have: an API key, a model on your own hardware, or your ChatGPT,
Claude, Cursor or Gemini plan through each company's official app. Built on the
[pi agent harness](https://pi.dev). **Source-available** and free for noncommercial use
([license](#license)).

Current release: **0.5.0** (see [what's new](CHANGELOG.md)).

## What it does

**Chat**
- Chat with the Assistant or any agent directly. Replies stream in and keep going on the server
  if you close the app.
- Photos, PDFs and files in chat, voice in and out (hands-free if you like), tables, code with
  Copy, Edit and Try again.
- **Apps in the chat**: ask for a calculator, tracker or game and it runs right in the reply.
  Give one its own link to share.
- Private chats that vanish, group chats with your household, read-only share links, saved
  prompts on `/`, and chats imported from ChatGPT and Claude.
- Pages, documents and long code open beside the chat.

**Agents**
- One Assistant that recruits, sets up and hands work to agents, then checks their results.
  Hand-offs run in the background so you can keep chatting.
- Every agent has its own model, tools, memory, skills, spending cap and an optional pet.
- Agents ask you questions as tap cards and wait for your OK before anything that matters.
- Ready-made starter agents for home (meals, bills, calendar, tutor, health log) and work
  (to-dos and email drafts, web research, a coder and a code reviewer).

**Everyday**
- Lists (groceries, to-dos, packing, bills) that you and the agents keep up to date.
- Routines that run on a schedule or a trigger, a one-tap daily briefing, and reminders
  ("remind me at 5pm").
- A document library for manuals and papers, and built-in web search with no setup.
- Push notifications, with Approve and Deny right on the notification.

**Work**
- **Projects** (the Shipyard): GitHub or local projects worked in a locked-down sandbox. Assign
  an issue and you get a pull request that passes CI, reviewed by a second agent first.

**Running it**
- Several people on one install, each with their own login, chats, usage and optional caps.
  Sign-in codes (two-step), single sign-on, and a list of signed-in devices.
- Usage and cost per person, agent and model, plan limit meters, and an OpenRouter page.
- Backups you can restore from Settings, a Health page and one-click updates.
- Your own look: light and dark, color themes, or a custom theme your AI builds with you. Plain
  words by default, ship words (Captain, Crew, Bridge) one tap away.

The full tour is in the [user guide](docs/README.md).

## Quick start

**On Unraid?** Follow the step-by-step [Unraid install guide](deploy/unraid/README.md).
**Want each code sandbox in its own VM?** See [VM sandboxes](docs/vm-sandboxes.md). Docker
Sandboxes (microVMs) is experimental: Docker supports it on Ubuntu 24.04+ only. It needs
`--device /dev/kvm`, `install-sbx` and a Docker account.
**On TrueNAS?** See the [TrueNAS SCALE guide](deploy/truenas/README.md).

Anywhere else, one command starts it (the database is built in):

```bash
docker run -d --name shipmate --restart unless-stopped -p 3000:3000 \
  -v shipmate-data:/data -v /var/run/docker.sock:/var/run/docker.sock \
  ghcr.io/addison16/shipmate:latest
```

1. Open <http://localhost:3000> (or `http://<your server's IP>:3000`). The first visit creates
   the owner account.
2. The setup guide walks you through connecting an AI, naming your Assistant, your household,
   starter agents, notifications and chat apps. Every step can be skipped and done later.
3. Say hello in **Chat**.

Everything lives in the `shipmate-data` volume. The Docker socket is optional: it lets
Projects run code in sandboxes and lets the Health page update Shipmate for you. Leave it out
to keep both off.

**Using it from outside your home?** Put it behind a reverse proxy with https and set
`SHIPMATE_URL` to that address. See [docs/reverse-proxy.md](docs/reverse-proxy.md).

**Prefer Docker Compose?** It runs Postgres in its own container and has optional local model
and voice services:

```bash
curl -fsSLO https://raw.githubusercontent.com/Addison16/ShipMate/main/docker-compose.yml
docker compose up -d                          # add --profile local-ai for a bundled Ollama
```

**No API key?** `docker compose --profile local-ai up -d` runs a small model on your own
machine. See [docs/local-models.md](docs/local-models.md).

**Install the app on your phone:** open Shipmate in the browser and use **Add to Home Screen**
(iPhone, Android) or **Install app** (desktop). This needs https, or `localhost`.

### Versions and updates

Images are tagged `ghcr.io/addison16/shipmate:0.5.0`, `:0.5` and `:latest`; `:edge` follows
`main`. Pin a version tag to choose when you upgrade. Upgrading is pulling the new image and
restarting: database updates run on start. **Settings → Health and updates** tells you when a
new release is out and can update in one click. See
[docs/health-and-updates.md](docs/health-and-updates.md).

## Docs

| Start here | |
| --- | --- |
| [User guide](docs/README.md) | Every page of the docs, by topic |
| [AI models and engines](docs/models-and-engines.md) | API keys, local models, ChatGPT, Claude, Cursor and Gemini plans, OpenRouter |
| [Agents and the Assistant](docs/agents.md) | How the Assistant hands work out, agent settings, memory, skills, tools |
| [Chatting](docs/chat.md) | Everything you can do in a chat |
| [Configuration](docs/configuration.md) | Every environment variable and what is in `/data` |

## Develop

```bash
pnpm install
docker compose -f docker-compose.dev.yml up -d   # Postgres on 5432
cp .env.example .env
pnpm db:migrate
pnpm dev                                          # server on 3000, web on 5173
```

`pnpm check` (build, lint, test) is what CI runs. Workspace packages resolve through their
`dist` folders, so run `pnpm build` once after pulling changes to `packages/*`. The design is
in [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md).

## License

Shipmate is **source-available, not open source**. It is licensed under
[PolyForm Noncommercial 1.0.0](LICENSE): use it, change it, self-host it and share it for any
noncommercial purpose (personal, hobby, nonprofit, education). Commercial use, including
running it inside a business, needs a separate license; open an issue to ask. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the contributor agreement.

Shipmate runs the official, unmodified Claude Code, Codex, Cursor and Gemini command-line apps
for subscription plans, signed in by you. It never copies or reuses their logins.

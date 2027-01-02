# Changelog

All notable changes to Shipmate. Versions follow [semver](https://semver.org); each release is
published as `ghcr.io/addison16/shipmate:<version>` (plus `:<major>.<minor>`, `:<major>` and
`:latest`). Database migrations run on boot, so upgrading is pulling the new image.

## Unreleased

- **Web VPN** routes Shipmate’s browser, web search and page reader through a dedicated VPN for selected agents or the whole crew. [Release notes for v0.6.34](docs/releases/v0.6.34.md)

- **New chat** asks who you want to talk to and starts a separate conversation every time. Choose a previous chat from the list to continue it. [Release notes for v0.6.33](docs/releases/v0.6.33.md)

- Local replies default to 32 lookups with loop detection. ShipMate recalculates the maximum reply after tool changes and handles Basalt’s reported token allowance. [Release notes for v0.6.32](docs/releases/v0.6.32.md)

- OpenCode runs local models, API-key agents and ChatGPT plan sessions. Existing Pi crew settings upgrade automatically and keep your model, permissions and chat history. [Release notes for v0.6.31](docs/releases/v0.6.31.md)

- Choose Standard (32), Extended (128), Developer (512) or Unlimited under **Settings → General** for local lookups per reply. All four modes detect repeated failures and unchanged results. Local coding agents can finish edits and verify saved files after reaching a limit. Playwright checks can go up to three minutes without reporting progress. [Release notes for v0.6.30](docs/releases/v0.6.30.md)

- Local agents can reopen a preview after a temporary connection failure. The Docker image now includes PyYAML and makes validation tools available to both agent accounts. [Release notes for v0.6.29](docs/releases/v0.6.29.md)

- The chat header now tracks live generation speed, including streamed thinking and tool preparation. It drops to zero during pauses and shows the reply average when complete. [Release notes for v0.6.28](docs/releases/v0.6.28.md)

- Failed file reads keep a short explanation when you reopen a chat. Local agents can reread a file after successfully creating or editing it. [Release notes for v0.6.27](docs/releases/v0.6.27.md)

- ShipMate refreshes stale browser snapshots and includes ripgrep (`rg`) in the Docker image. Agents get recovery tips for missing page methods, unmatched quotes and project containers without `rg`. [Release notes for v0.6.26](docs/releases/v0.6.26.md)

- Choose **Steer** to correct a reply in progress or **Queue** to send a follow-up afterward. Finished helpers' pets leave the chat, and local models keep basic browser tools on follow-ups when Browser is connected. [Release notes for v0.6.25](docs/releases/v0.6.25.md)

- Local models now see a smaller set of tools for each request. With Browser connected, they can use Playwright when a page returns no readable text or you ask them to try again. [Release notes for v0.6.24](docs/releases/v0.6.24.md)

- Local planning and search reviews accept clearly formatted model replies and fit quoted or multilingual excerpts to the available context. Expand **Plan** or **Review** to see the cause of a failure. [Release notes for v0.6.23](docs/releases/v0.6.23.md)

- **Today.** One screen for what needs you: approvals and questions to answer, server alerts, what is running, and what finished in the last day, each with its next step. It is first in the menu and the phone bar. Servers moves from the default bar to Today and the menu; a bar you arranged yourself stays as it is, and Today can be added under **Settings → Mobile navigation**.
- **More room on a phone.** The message box has one + button for photos and files, page titles are smaller, and Copy, Edit and Try again show on the newest messages only. Tap an older message to see its buttons. An agent's page now opens on its settings, with its persona in the last tab.
- **Less memory and quicker chats.** Tool servers that keep nothing between requests (Fetch, Time, Web search, Memory, Weather, Filesystem and Git) run once and are shared, instead of starting again for every open chat. Long chats open with the newest 30 messages, and screens with a model picker load only the models you can use. Keys for tool servers are now used exactly as saved, even with a `$` or `!` in them.
- **Faster, smoother app.** Shipmate opens with about a sixth of the download it needed before, and each page loads on its own. Typing in a long chat no longer lags. Agents get ready while you type, so the first reply in a chat starts sooner.
- A page that fails to open now says so and keeps the menu working, instead of leaving a blank screen. A tab left open across an update reloads itself when it needs a page from the new version.
- A new chat offers your saved prompts and a few ideas to start with. Routines show their schedule in words, Audit fits a phone, small buttons are easier to tap, and a model's error shows its sentence with the raw text under **More details**.

- Tap the summary above a chat reply to expand or collapse every tool call. Choose the default view or hide summaries under **Settings → Chat and apps**. New replies keep failed calls marked after reopening the chat.

- Set up [Host terminal](docs/server-management.md#ssh-host-access) and approved workload actions together with one local confirmation. The SSH screen distinguishes missing reports, incomplete setup and active terminal access.

- In an owner chat, follow a read-only investigation with a separately approved repair. Connect [Nginx Proxy Manager](docs/server-management.md#change-a-proxy-destination) for single-domain destination changes with port and SSL verification.

- Customize the mobile bottom bar, keep it visible inside chats and swipe from the left to open navigation.
- Review [Docker monitoring additions, connector registration and longer host scripts](docs/server-management.md#server-tasks-in-chat) in direct owner chats. Scripts require an updated local connector with Host terminal enabled.
- Use built-in platform procedures and [check installed app releases](docs/app-planner.md#check-installed-releases-in-chat). Added app guidance for Grafana, Prometheus, Paperless-ngx and AdGuard Home.

- Opt into live Docker inventory, disk and SMART checks or individually approved host Bash commands on local Unraid and Docker hosts. Each agent needs a separate grant. [Read the SSH access warning and setup instructions](docs/server-management.md#ssh-host-access).

- Fix Docker and Unraid imports, monitoring and identity checks for containers without a Docker health check. Existing local connectors need **Overview → Add workloads → Update the host connector** after upgrading Shipmate.
- See the estimated workload total before copying an update. The host checks the saved count and identifies missing workloads and unavailable log access separately before saving.
- Copy SSH setup as one line with a visible end marker and recovery instructions for incomplete Unraid terminal pastes.
- Use Servers → Monitoring for focused agent investigations, repair verification, comparisons, configurable alerts, maintenance windows, opt-in weekly summaries and [optional host checks](docs/server-monitoring.md). Existing connectors keep working without extra software.
- Click the flagged issue count to review evidence. Search and download server history with no automatic retention limit. Each occurrence has a separate timeline for repair notes, escalations and recovery.
- Choose individual Discord webhook alerts and recoveries for each server. Previous alert preferences carry over, and you can pause delivery without deleting the webhook.
- Set the homepage icon from an AI theme, a shared app or an upload. Each shared app has its own tab, Apple touch icon and manifest.
- Add optional restricted SSH to paired Unraid and Linux Docker hosts. Owners can discover containers and select file permissions. Managing agents can request approved lifecycle actions and individual JSON setting edits.

- **[Server dashboard](docs/server-management.md#server-charts-and-container-controls).** Host-only setup skips names. Docker discovery offers a one-time checklist. Add workloads and update local connectors after pairing. Review recent charts, request logs and confirm documented Docker actions from the dashboard. Discord alerts and read-only folders with temporary download links start off.

- **[Guided server connection](docs/server-management.md#connect-with-the-wizard).** Connect directly
  from Servers or an agent’s settings. The wizard checks the host, installs the matching connector
  using a one-time code and verifies the first live report. All agent access starts off.

- **[Server management](docs/server-management.md).** Owners can grant individual agents
  inspection or approval-based management of Unraid, Linux Docker, Proxmox VE guests and
  TrueNAS Apps. Chat changes need official references and a new approval. All access starts off.
  The owner dashboard adds Server Doctor, notes, history, protected workloads and per-agent
  alerts. [Native Unraid API mode](docs/unraid-api.md) supports remote inspection and limited changes.
  The [app planner](docs/app-planner.md) checks releases and exports reviewed Unraid templates.
  Upgrade the host connector to use [private snapshots and rollback](docs/server-recovery.md).
  Automatic recovery of a failed container requires separate host and owner permission.

- **Update notices.** Owners and admins can review a newer GitHub release from the
  desktop sidebar or mobile menu and dismiss it until the next release.
  [How update notices work](docs/health-and-updates.md).

- **Local app agents.** Opt in by model to build a small first version, then implement
  features in sequence or with up to six parallel agents. The lead checks and delivers
  the integrated app. [Setup and engine limits](docs/chat-apps.md#local-app-agents).

- **Research before app builds.** Open **Research plan** and **Design notes** to see the
  behavior and interface checks, sources and assumptions that guide the build and later fixes.
  [How research works](docs/chat-apps.md#research-before-building).
- **Unlimited local replies by default.** Local models can use the available context for a
  reply. To remove a saved cap, choose **Use unlimited** and **Save sizes** on the provider card.
  [Reply limits](docs/models-and-engines.md#how-long-a-reply-can-be).

- **ChatGPT and Codex discovery.** Shipmate checks both lists at startup and every 15 minutes,
  detects the installed Codex version, and updates open model pickers. Use **Refresh models**
  on either provider card for an immediate check.

- **App planning and debugging.** Local models plan short app and game requests,
  then check completed drafts and can try one repair. File builds support a check
  without publishing and run the checks again before creating a version.
  [See the workflow](docs/chat-apps.md#planning-and-debugging).

- **Local model fixes.** Short controls questions can use an HVAC profile or
  recent job context. Shipmate checks llama.cpp's chat template for tool support
  and trims tool definitions when they would leave too little room to reply.
  [See the setup and example](docs/local-models.md#short-hvac-questions).

- **Local reasoning.** Auto narrows tools by task, follows up on reported readings
  and failed attempts, keeps pending checks for **Continue**, and reviews attachments
  on the answering local model. Manual searches preserve revisions. Evidence checks
  cover common point readings, citations and arithmetic. [Run the benchmarks](docs/local-models.md#benchmarking-a-local-model).

- **Live chat activity.** Follow memory and document lookups, tool calls, local planning,
  answer reviews, corrections, and retries alongside an elapsed timer. Reopening a chat
  restores its current step. [See the indicators](docs/chat.md#while-you-wait).
- **OpenRouter model labels.** Each new reply keeps the model reported for the final call
  alongside the selected route. If OpenRouter reviews a local answer, the reviewer appears
  separately on the Review chip. [See the routing guide](docs/models-and-engines.md#openrouter).
- **Learning from confirmed fixes** starts enabled for eligible local chats. Previous choices
  are preserved. [Learn how to confirm a fix or turn it off](docs/local-models.md#learning-from-confirmed-fixes).
- **Apache License 2.0.** Shipmate now permits personal and commercial use under the
  [Apache License, Version 2.0](LICENSE). Docker images include `/app/LICENSE` and
  `/app/NOTICE`. Earlier releases retain their original licensing information.
- **Backup models.** When an agent's model reaches a usage limit, the next backup model answers
  instead. That covers a Claude or ChatGPT plan's limit, an API quota or rate limit, and used-up
  credits. The chat gets a one-line note saying which model took over. Set backups for
  everyone under Settings → General, or for one agent on its Settings tab. Backups can run on
  any engine (Claude Code, Codex, Cursor, Gemini CLI or Shipmate), and a backup on a different
  engine gets a recap of the chat so far. A model at its limit is skipped until the limit resets.
  Guide: [docs/models-and-engines.md](docs/models-and-engines.md#backup-models).
- **New ChatGPT models show up on their own.** The ChatGPT plan's model list came from the
  copy built into Shipmate, so new OpenAI models (like GPT-6.2 Astra and Sol) were missing
  until an update. Shipmate now reads the list from OpenAI for your signed-in plan, the same
  list the official Codex CLI uses, about once an hour, and Codex crew use the list Codex itself
  offers. If OpenAI can't be reached, the last list (or the built-in one) stays.
- **Docker Sandboxes (experimental).** Settings → Shipyard sandbox → Isolation can now run
  each project's sandbox on Docker's own microVMs (`sbx`). Docker supports `sbx` on Ubuntu
  24.04+ only, so this is marked experimental and falls back to a normal container when it
  fails. It needs `--device /dev/kvm`, `docker exec -it shipmate install-sbx`, and a Docker
  account token entered in Settings. Guide: [docs/vm-sandboxes.md](docs/vm-sandboxes.md).
- **The image is now based on Debian 13** (was Debian 12), which `sbx` needs. Postgres stays
  17 and your data is untouched. On first start, Shipmate refreshes the database's recorded
  collation version so Postgres doesn't warn about it.
- **Close a picture you open.** Tapping a picture in a chat opened the raw file, and an
  iPhone home-screen app has no back button, so there was no way out. Pictures now open full
  screen inside the app: tap **✕** (kept clear of the notch), tap the dark area around it,
  swipe down, or press Escape to close. With several pictures, swipe sideways or use the
  arrows.
- **Queued messages line up.** Typing more than one message while a reply is still coming
  used to fold them into a single message, which looked like the newest one had replaced the
  others. Now each one waits in its own row above the message box, numbered in the order it
  will go, and they send one at a time, each after the reply to the one before it. Every row
  has **Edit** (puts it back in the message box) and **×** (removes it).
- **Sandboxes in their own VM.** Settings → Shipyard sandbox → **Isolation** can run each
  project's sandbox in a small VM with its own kernel, using a runtime on your Docker host
  such as Kata Containers (or gVisor). **Test** checks it really gets its own kernel. If the VM
  can't start, the sandbox runs as a normal container and Health says so (untick the box to
  make that an error). Guide: [docs/vm-sandboxes.md](docs/vm-sandboxes.md), which also says why
  Docker's own Sandboxes (`sbx`) don't fit Unraid yet. Env: `SHIPMATE_SANDBOX_RUNTIME`.
- **OpenRouter models can run an agent.** An agent's settings refused any OpenRouter model
  (like `openrouter/anthropic/claude-fable-5`), because their names have a second slash. They
  save now, so an agent can run on any model you can pick for photos.
- **Local models that can see photos get them.** Shipmate treated every model on your own
  server as text-only, so photos went to another model even when yours has vision. It now asks
  the server (Ollama, LM Studio and llama.cpp say), and each local provider on the Providers
  page has **Can see photos**: Yes, No, or ask the server.
- **Model for photos per agent.** When an agent's own model can't see photos (a local model,
  say), its settings now show **Model for photos**. Pick the model that answers its messages
  with photos, or leave it on Settings → Photos. The chat note says where to change it.
- **Limit what a member can use.** Settings → Users now shows each person as a card. For a
  member, **Can use → Change** picks either all agents or only the ticked ones. The Assistant
  stays available to them, but it hands work only to the agents you ticked. The limit also
  covers group chats, routines and other apps. Members can't change models, so each agent's
  model is the one they get.
- **Caps count plan use at API prices.** Each person's monthly cap has a **Count plan use**
  checkbox. It's on by default, including for people already added, so use through a Claude,
  ChatGPT or Cursor plan counts at its API-price estimate (the "Saved" figure under Cost and
  usage). Turn it off to cap only real API spend. Plan models without an API price, like
  Cursor's own and local models, count as $0.
- **Reply speed in the chat header.** Beside the context ring, a small "tok/s" shows how fast
  the reply is being written while it streams, then the last reply's speed. On the Shipmate
  engine (pi) the final number is counted from the model's own token figures, with waiting for
  the first word and tool time left out. Claude Code, Cursor and Gemini CLI get a guess from the
  text, marked with "~"; Codex sends whole blocks, so it shows no speed. Tap it for details.
- **Long replies from local models no longer stop at 8,192 tokens.** Shipmate gave models on
  your own server (Ollama, LM Studio, llama.cpp, vLLM) at most 8K tokens per reply, and a
  thinking model's thinking counts toward that, so long answers were cut off partway. They now
  get a quarter of the context, up to 32K, and you can set **Longest reply** on the provider
  card. A reply that still hits its limit gets a note with a **Continue** button. Cloud models
  already used each model's own limit and are unchanged.
- **The Assistant has full access by default.** It sets everyone else up, so it now gets every
  tool, every MCP server that is set up, helper agents and its own skills, runs its tools
  without approval cards, and can read and change the other agents' instructions, skills,
  prompts and pets. Existing installs switch it on once at the next start. Giving another agent
  more access still asks you, its settings changes still go through those cards, and people's
  memories and chats stay out of reach. Its shell commands run as a limited user that can't
  reach Shipmate's keys, sign-ins or database (outside the Docker image they still ask first).
  Untick **Full access** on its Settings tab to pick its tools one by one again. Works on the
  Shipmate and Claude Code engines.
- The limited user Codex runs as can no longer read agents' memories and chat sessions, the
  document library, project checkouts or the logs.
- **Big apps and games no longer have to fit in one reply.** An agent can now build an app as
  files (a page with its scripts, styles, pictures and sounds) and put it on its reply with the
  new `publish_app` tool, on every engine. Shipmate packs the files into one app that opens like
  any other, with versions, Code and Share. Ask for its own page ("so I can add it to my home
  screen") and its link is made for you, shown under the app. Up to 50 MB per app by default; the owner can change that
  (10 to 200 MB) under **Settings → Chat and apps → Big apps**. See
  [docs/chat-apps.md](docs/chat-apps.md#big-apps-written-as-files).
- **Apps in chats keep running.** Until now an app stopped the moment you closed its panel,
  switched chats or went to another page, and started over next time. Now it keeps going (timers,
  music, games) while you move around Shipmate. A **Running apps** list above your chats opens
  one again as it is or stops it, and an open app has **Stop** next to Close. Up to 4 stay open
  at once. Would you rather they pause? **Settings → Chat and apps → Pause it** holds an app
  still where it is and carries on from there when you open it again. The limit: closing the
  browser tab or the phone app (or the phone putting it to sleep) ends them, and an app then
  starts again from what it saved; agents are now told to save progress as it changes.
- **Settings → Chat and apps** is new. Besides the choice above it has **Open new apps by
  themselves** (on a computer) and **Chats you share**: every chat with a read-only link, with
  Stop sharing, which had no list anywhere before.

- **The sign-in screen matches your theme.** On a phone or home-screen app nobody has signed in
  on yet, the sign-in screen now shows the owner's colors, logo and app name instead of the stock
  teal Shipmate look (light or dark still follows the device). After someone has signed in, it
  keeps their look, now also right after signing out. Opening a members-only shared app while
  signed out now goes to this sign-in screen instead of a plain white note, and opens the app
  once you sign in (single sign-on too).

- **Fixed: Shipmate crashed when a Claude Code agent wrote a file.** The tool summary shown in
  chat expected every tool's `content` to be a list, but Write (and other tools) send the file's
  text there, so `summarize` threw inside the CLI's output stream and the whole server stopped,
  cutting off every reply in progress. Picking the reply back up then crashed it again. Summaries
  now handle any shape and never throw, and a broken handler for one CLI event (Claude Code,
  Codex, Cursor or Gemini) now loses that event and logs it instead of stopping Shipmate.

- **Settings > Logs.** The owner can read Shipmate's log in the app: each restart and how
  Shipmate stopped before it (restarted, stopped unexpectedly with the error, or most likely out
  of memory when no error was seen), and the recent log lines, problems only or everything, with
  Copy and Download all. Keys, tokens and passwords are hidden, so it is safe to paste. The log
  is kept in `/data/logs` (two files of up to 2 MB), so it survives a crash or an update.

- **The LICENSE file is PolyForm Noncommercial 1.0.0 again.** Since October 12 it had held the
  GPL v2 text by mistake, while the README, NOTICE and image labels said PolyForm Noncommercial.
  It now has the official PolyForm Noncommercial 1.0.0 terms, and every package and the Docker
  image say the same. Shipmate is source-available: free for noncommercial use; commercial use
  needs a separate license.

- **A reply cut off by a restart picks itself back up.** When Shipmate stops in the middle of a
  reply (an update, a restart, or a crash), the agent now carries on by itself once Shipmate is
  back, instead of leaving "that reply was lost". It is told what happened and to check what is
  already done before redoing anything. This happens once per message, within 6 hours, and not
  after restoring a backup; if the second try is cut off too, the chat says so and waits for you.
  Stopping Shipmate cleanly (`docker stop`, an update) no longer marks the reply as failed.
- **The note says why Shipmate stopped.** "Shipmate was restarted" for an update or restart,
  "Shipmate stopped unexpectedly" for a crash or the container running out of memory, with the
  error itself behind More details when Shipmate saw it.
- **Fewer crashes.** A stray error in one chat (a promise nobody waited for, or a connection
  that closed mid-write) is logged and Shipmate keeps running, instead of the whole server
  stopping and cutting off every reply in progress. Other errors are logged in full before it
  stops, so `docker logs shipmate` shows the cause. Checking ChatGPT plan limits can no longer
  crash Shipmate when Codex exits early.

## 0.5.0 — 2026-12-01

- **Apps get their own link.** In an open app, Share gives it its own address on your Shipmate
  (`/apps/<name>-<random>`), full screen with no chat around it, so people can use an app as
  soon as an agent builds it. Pick who can open it: anyone with the link, or only people signed
  in to this Shipmate. The link stays on the version you shared until you tap "Update to this
  version"; Stop sharing turns it off. Settings → Shared apps lists every shared app (owners and
  admins see everyone's). The app runs in the same locked frame as in the chat, now behind a
  strict page policy too: no network, no Shipmate sign-in or API, and nothing it saves leaves
  the visitor's browser. Apps from private chats cannot be shared. Database migration 0026.

- **Apps in the chat.** Ask any agent for an app, game, calculator or tracker and it shows up as
  an app card in the reply. Open runs it beside the chat (full screen on a phone, with a Full
  screen button on a computer); Code shows what it is made of; Restart starts it again. Asking
  for a change makes a new version under the same title, and the version picker goes back to
  older ones. A new app opens by itself on a wide screen. Apps are a whole HTML page or a React
  component; React and Tailwind are built in (CDN script tags for them are swapped for the
  built-in copies, and `text/babel` scripts are compiled), and `localStorage` works and is kept
  on this device per chat and app (up to 512 KB). Apps run in the same locked frame as other
  previews: no network, no access to Shipmate or its sign-in. When an app breaks, a bar shows
  the error with Fix it, which puts the error in the message box for the agent. Every engine is
  told how to write them, in chats read in the web app. Known limits: an app's saved data stays
  in this browser (also for a private chat after it ends), and other libraries from the internet
  cannot load. See docs/chat-apps.md.

- **OpenRouter page.** Settings → OpenRouter (owners and admins) puts OpenRouter in one place:
  credits left (add an optional management key, since OpenRouter only shares the balance with
  one), what the key used today, this week and this month, and the key's own limit if it has
  one. A monthly limit for OpenRouter stops agents on OpenRouter models once Shipmate has
  recorded that much spend this month, alongside people's and agents' own caps. This month's
  OpenRouter spend is broken down by model, person and agent. The model list comes live from
  OpenRouter with prices, context size and picture support, searchable and filterable (free,
  sees pictures, uses tools); tick the ones you want and only those show when choosing a
  model. Models OpenRouter added after this version show "Needs an update". There is also an
  "Add your OpenRouter key" box when none is saved, and links from the Providers and Usage pages.

- **A full user guide.** The README now gives the whole picture in plain words, and docs/ has
  new pages for chatting, agents and the Assistant, models and the five engines (with
  OpenRouter), routines and lists, documents and web search, Discord, Telegram and Slack,
  usage and caps, and people, sign-in and backups. docs/README.md lists them all.

## 0.4.0 — 2026-11-22

- **Group chats.** In a chat's menu, Add people ticks who else in the household joins it. They
  see everything said in it, before and after, get replies as they are written, and can write
  too; the chat shows in their list tagged "Group". The agent answers whoever wrote last with
  that person's permissions, and the cost counts as theirs; questions and approvals go to that
  person only. Only the person who started the chat can rename, share or delete it or change
  who is in it; anyone added can leave. Not for private chats or project chats.
- **Share a chat as a link.** In a chat's menu, Share link makes a read-only link. Anyone who
  has it can read the chat as it was at that moment, without signing in: the words only, no
  files or tool details. Later messages stay out until you press "Include new messages".
  Shared chats carry a "Shared" tag, and Stop sharing (or deleting the chat) ends the link.
  Private chats cannot be shared. The link works for people who can reach your Shipmate's
  address.
- **Sign-in codes (two-step sign-in).** Settings → Profile and account → Sign-in codes: add
  Shipmate to an authenticator app (tap on a phone, or scan the picture from a computer), and
  sign-in then asks for the app's code after your password. You get eight backup codes for a
  lost phone, the owner can turn codes off for someone on the Users page, and wrong codes
  count toward the same pause as wrong passwords. Lost everything? Start once with
  `SHIPMATE_SIGN_IN_CODES=off` (docs/configuration.md). Single sign-on is not affected.
- **The Assistant hands work over and stays free.** A job the main Assistant (the Captain)
  gives to another agent now runs in the background as a task. Each task has a card in the
  chat (Waiting to start, Working, Needs you, Done, Could not finish, Stopped), you can keep
  chatting meanwhile, and several tasks run side by side. When one ends, the agent's reply
  appears in the chat, and the Assistant checks it, sends it back with notes if something is
  missing (up to 3 times), or tells you the outcome in a line or two. Open a card to watch the
  task, write to that agent, or stop it. A line above the message box shows what is still
  running, and a task's questions and approvals show in the main chat. Settings → General →
  **Tasks at once** sets how many run together (default 3). Discord, Telegram and Slack get the
  hand-over and the result as messages; routines and other apps still get one complete answer.
  See [docs/background-tasks.md](docs/background-tasks.md).
- **Keys for other apps.** Settings → Other apps makes a personal key so Siri Shortcuts, Home
  Assistant or a script can send a message to one of your agents and read the reply. A key can
  only message agents and read the chats it started: not your other chats, files or settings.
  Chats it starts show in your list marked "Other app", their cost counts as yours, and a key
  can be removed at any time. Steps for Shortcuts and Home Assistant: docs/other-apps.md.
- **Context and usage limit meters.** A small ring in the chat header shows how full the
  chat's context is (tap it for the numbers and a Start fresh link). It shows for agents on
  Shipmate's own engine and on Claude Code; Codex, Cursor and Gemini CLI manage their own
  context and don't report it. Settings → Usage and cost now opens with Usage limits: the
  Claude plan (from what Claude Code reports while it replies), the ChatGPT plan (read from
  Codex when you tap Check), this month's spend per API-key provider, your own monthly cap,
  and "no limits" for your own servers. Nothing is sent to a provider just to check.
- **Private chat.** Under New chat there is a Private chat button for a one-off talk. The
  agent cannot save anything from it to memory, it is left out of search and of activity
  summaries, and it is deleted when you press End chat or after an hour without use. Limits:
  what it costs still counts toward usage, a backup taken while one is open includes it, and
  agents that run on Claude Code, Codex, Cursor or Gemini keep their own record of the talk
  on your server, which Shipmate does not remove.
- **Open things beside the chat.** A page, picture (SVG), document or long piece of code in a
  reply gets an Open button. It opens next to the chat on a wide screen and full screen on a
  phone, with Preview and Code views, Copy and Save. A page an agent wrote runs in a locked
  frame: its own scripts work, but it cannot reach Shipmate, your sign-in, or send anything
  out to the internet.
- **Import chats from ChatGPT and Claude.** Settings → Import chats: pick the export .zip (or
  the conversations.json inside it) and your old chats appear in your own chat list, marked
  "From ChatGPT" or "From Claude", with their original dates. The file is read on your device
  and only the words are sent; pictures, files and voice recordings are left out. Importing
  the same file twice adds nothing twice, imports can go straight to Archived, search finds
  them, and when you carry one on the agent is shown the last part of it.
- **Saved prompts**: keep the messages you send often under Settings → Saved prompts, for
  yourself or shared with everyone. In any chat, type `/` and a list opens above the message
  box; pick one and it lands in the box, ready to edit and send. Typing more after the `/`
  narrows the list, and `/new` is in the same list.
- **Sign in from the app**: the Claude subscription, Codex and Gemini CLI cards on Providers
  now have a Sign in button (owners and admins). Shipmate runs each app's own official sign-in
  on the server and shows its link, plus Codex's code to type or a box to paste the code Claude
  or Google gives you, so `docker exec` is no longer needed. The login stays in each app's own
  folder; Shipmate never reads or keeps it.
- **Web terminal** (Settings → Terminal, owner only): a shell on the Shipmate server in the
  browser, with extra keys for phones. It is off until the owner turns it on, every opening is
  in the Audit log, it closes after 30 minutes with no typing, and `SHIPMATE_TERMINAL=off`
  keeps it off for good.
- **Fix**: restoring a backup could fail now and then with "relation … does not exist" while
  it reset the table counters, because that step sometimes looked at Postgres's own tables.
  It now looks only at Shipmate's tables.
- **Built-in web search**: every agent, on every engine, can now look things up without an
  MCP server. `search_web` uses DuckDuckGo out of the box, or your own SearXNG: choose under
  Settings → General → Web search (there is a Test button, and Off). DuckDuckGo has no official
  service for apps, so Shipmate reads its results page and it can be limited for a while;
  SearXNG is steadier and has to allow the `json` format. `read_web_page` reads a public page
  as text and can be turned off. It only goes to the public web: addresses on your home
  network are refused, also after a redirect, and the page is loaded only from the address
  that was checked.
- Two documents can no longer share a name: a second "manual.pdf" becomes "manual (2).pdf".
- **Documents**: a new place under Settings → Documents for manuals, policies and letters
  (PDFs and text files). Add them once and every agent can look things up in them: agents
  get `search_documents`, `read_document` and `list_documents`, on every engine, and are told
  to say which document an answer came from. Tick "Only for me" to keep a document private.
  The page has a search box that runs the same search the agents use. Search matches words
  (Postgres full-text), so it needs no extra model; scanned PDFs without text are refused.
- **Restore a backup from Settings**: each backup under Settings → Backups has a Restore
  button (owner only). You type RESTORE to confirm, Shipmate first saves a backup of how
  things are now, puts the chosen backup back, then restarts and reloads the page. It relies
  on the container restarting itself, which the compose file and Unraid template already do.
  While a restore runs, chats, routines and chat apps are stopped and changes are refused, so
  nothing from before is written on top of the restored data.
- **Fixes**: sign-in tries sent at the same moment are now counted one at a time, so a burst
  cannot get past the wrong-password limit. "Remind me in 0 minutes" sets a one-time reminder
  instead of an hourly routine.
- **Add and change what an agent remembers**: the memory list on an agent's page has Add and
  Edit, so you can write a note yourself or fix one the agent got wrong. Shared notes need an
  admin.
- **Chat upkeep**: type your next message while a reply is still coming and it sends itself
  when the reply is done ("Send when done", or Enter on a computer; Cancel puts it back in the
  message box). A chat's ⋯ menu has **Save as file** (the whole chat as a Markdown file) and
  **Archive**, which folds the chat away under "Show archived" at the end of the list; writing
  in an archived chat brings it back. Long chats open with their newest 100 messages and a
  "Show earlier messages" button, so they load quickly on a phone. New chats get a tidier name:
  the greeting and "can you please" are dropped and the name is never cut mid-word.
- **One-time reminders**: a routine can now run once at a set time ("Once, at a set time" on
  the routine form), then turn itself off. Ask in chat ("remind me in 20 minutes", "remind me
  at 5pm") and the agent sets it up, with your OK as for any routine. A reminder that came due
  while Shipmate was off still runs when it starts, if it is less than 12 hours late.
- **Quiet hours**: each device under Settings → Notifications has a "Quiet hours" checkbox with
  two times. Nothing is sent to that device between them; it is all still in the app.
- **Safer sign-in**: after five wrong passwords for an account from one address, sign-in for
  it pauses for 15 minutes (and after 30 wrong tries from one address, for any account). The
  pause is noted in the audit log. Settings → Profile and account has a new "Signed-in devices"
  list: see where you are signed in, sign one device out, or sign out all the others. Changing
  a password now signs every other device out.
- **Chat basics**: every message has a Copy button, and so does every block of code. Replies
  now show tables as tables (wide ones scroll sideways), plus checklists, crossed-out text,
  divider lines and colored code. Your newest message has Edit, which puts it back in the
  message box, and the newest reply has Try again, which sends your message once more (the
  agent still remembers its first answer). On phones and tablets, Enter now makes a new line
  and the Send button sends, since a touch keyboard has no Shift+Enter. Tap a tool chip to
  read its whole line.
- **Group chat fixes.** The Assistant now always works with the permissions of the person
  whose message it is answering, also right after a background task reported back. Someone
  removed from a group chat while a reply is being written stops getting that reply.

## 0.3.5 and earlier

- **Leaving the app no longer loses work**: agents always kept working on the server after you
  left, but when something went wrong while you were away, the error only went to open pages,
  so you came back to your message with no reply and no reason. Now the reason is saved in the
  chat (with "More details") and sent to your phone. Questions and approvals now wait for you
  for a day instead of 15 to 30 minutes, so they are still there when you come back. If
  Shipmate restarts while an agent is working, the chat says so instead of waiting forever. An
  open chat also reloads when you switch back to it, in case the phone quietly dropped its
  connection.
- **Claude Code agents can work on Shipyard projects**: an agent on your Claude subscription
  used to refuse project work ("cannot work in Shipyard workspaces"). It now works in the
  project's folder, and every shell command it runs (git, tests, builds) goes to the project's
  sandbox through Shipmate's `bash` tool, with the same approvals as before. The Runs on hint also
  says Claude Code for an agent that follows a Claude subscription default.
- **Local models use their real context size**: Shipmate told pi every local model held 32K
  tokens, whatever it could really hold. Once a chat grew near that, pi asked the model for a
  reply only a token long and the chat went blank. Shipmate now asks the server how much each
  model holds (llama.cpp, vLLM, LM Studio and Ollama say so) and uses that, keeping 32K only
  when the server doesn't say. Each local provider on the Providers page has a "Context size"
  box to set it yourself. Long chats on small models are summarised earlier so they keep fitting,
  and a chat that truly no longer fits now says so and suggests Start fresh instead of
  answering with nothing.
- **The Codex engine works in Docker**: every Codex reply failed with "bwrap: No permissions to
  create a new namespace", because Docker blocks the tool Codex uses to lock itself down. Where
  that happens, Shipmate now runs Codex as its own limited account instead. That account can't
  open keys, sign-ins, people's files or the database, and can only change an agent's folder
  when the agent is allowed to edit files. This also makes ChatGPT-plan pictures work. Nothing
  to set up: update the image.
- **Pictures on your ChatGPT plan**: Settings, Photos and voice, Pictures and pets has a new
  choice, "Your ChatGPT plan (through Codex)". Every agent and pet can then make pictures with
  Codex's own image tool on your plan, with no API key. It needs ChatGPT Plus or higher and Codex
  signed in with ChatGPT. Pictures count against the plan, not your spending caps. An agent asked
  for a picture with nothing set up now says where to set it up.
- **The Engine field tells the truth**: an agent on the crew default showed "Shipmate (pi)"
  even when the default was a Claude subscription model, so its turns really ran on Claude
  Code. The Engine field now shows the engine it actually runs on and says why. In the model
  picker, choices that move an agent to another engine are marked (for example "Claude
  subscription · switches to Claude Code"), so picking one is never a surprise.
- **Outages at OpenAI and other AI services are ridden out**: when a service has a short
  outage (like OpenAI's Cloudflare "Error 520"), is overloaded, rate-limits you or drops the
  connection, Shipmate now keeps retrying for about 90 seconds instead of 14, so most hiccups
  never show. If it still fails, the chat says so in one plain line (for example "OpenAI is
  having trouble right now…") with the raw error behind "More details", instead of a wall of
  JSON. Discord, Telegram, Slack and routine results get the same short line.
- **Tidier chat header on phones**: the open chat's name and who answers now sit in the empty
  middle of the top bar, so the row below only has Back, the project tag, Hands-free, Start
  fresh and a "more" button (Pin, Rename, Delete). The project tag no longer covers the title.
  Narrow desktop windows use the same "more" button.
- **Theme names show everywhere**: after switching themes, question cards still said "Captain
  asked", and agent pages, settings, help text, routines and phone notifications kept the old
  ship words. They now all use your theme's names, including the coordinator's stock name and
  the roles the starter agents came with. Names you gave agents yourself stay as they are.
- **Upgrading no longer breaks the built-in database**: v0.3.1's database account got different
  IDs than v0.3.0's, so an upgraded install couldn't open its own database files and kept
  restarting ("cannot create /data/postgres/server.log: Permission denied"). On start, Shipmate
  now hands any database files it can't use back to its own database account, and that
  account's IDs are fixed so this can't shift again.
- **Crew make pictures**: ask any crew member for a picture and it shows on the reply. It uses
  the image model picked under Settings → Photos and voice → Pictures and pets (an OpenAI key or
  a local image server such as LocalAI), the same one pets use. Crew on the Codex engine use
  Codex's own image tool with your ChatGPT plan instead.
- **Routine results reach you**: a routine that finished used to say "succeeded" and put its
  answer in a hidden chat. Now each routine's latest result shows in the chat list under the
  routine's name (marked "Routine"), and you can reply there to follow up. A notice pops up in
  the app, the phone notification opens that chat, and the result is also sent on Discord
  (that crew member's channel), Telegram and Slack (your direct messages) if you linked them.
- **Fixes from the Captain's own scan**: a crew member whose model isn't set up now gets a note
  in the chat naming it, instead of quietly answering on another model. The Captain can no
  longer save a model name that doesn't exist (it is told which ones work), `list_models` shows
  the crew default, and a crew member's model lives in one place (picking a model drops an old
  Claude Code model that overrode it). New `list_mcp_catalog` tool, so the Captain stops
  guessing server ids. Crew on Claude Code can use the MCP servers they are given (each call
  still goes through approvals). The image now ships Chromium, so the browser server starts
  (each conversation gets a fresh browser profile). Web search shows "needs secrets"
  until it has a SearXNG URL or a Brave key. The Weather, Docker and SQLite servers start again
  (a new MCP library broke them). Crew shell commands no longer see `NODE_ENV=production`, so
  `npm install` gets dev packages, nor Shipmate's own secrets. Long hand-offs to Claude Code
  crew no longer drop after a few minutes, and a hand-off that fails partway gives the Captain
  what was done so far. `crew_settings` explains that `tools: []` means all built-in tools.
  Every Captain now gets a short "Setting up crew" guide in its instructions (which tools to
  check for model names and server ids), whatever its standing orders say, and every crew
  member is told to ask the Captain when a tool or server is missing. The Health Log starter is
  now private (only the person who adds it, and admins, see it).

- **Tidier Usage and cost page on phones**: Month and Show (Mine / Everyone) sit side by side
  and line up, money shows as cents ($0.00, not $0.0000), the subscription note is one line
  with "More details", and the chart buttons and table names no longer wrap.
- **Crew pets (optional)**: any crew member can have a little creature that hangs out on the
  message box, dances while that crew member works and hops when the reply lands. Off until you
  make one: tap "Make a pet" on a crew member's Settings tab (or just ask the Captain), answer a
  few tap questions, and keep or redo the result. Pictures come from the image model picked
  under Settings → Photos and voice (an OpenAI or OpenAI-compatible provider, a local image
  server); without one, the Captain draws the pet as an SVG, so it always works. See [docs/pets.md](docs/pets.md).
- **The crew keep working when you close the app**: a reply carries on on the server when you
  close the tab or the phone app, as it always did, and now a chat you open again mid-reply
  shows everything written so far and the Stop button, then keeps streaming. Coming back to
  the phone app after a while reconnects at once instead of waiting on a dead connection.
- **Custom themes, built by your AI**: Settings > Appearance > Make a custom theme opens a chat
  where the Captain follows a step-by-step build guide (`theme_build_guide`) to make a theme
  around any idea, a trainer adventure or a company with a CEO: accent color and grays (light
  and dark, kept readable automatically), font, corners, an original SVG logo, the app's words
  (Bridge, Crew, Captain, Watches, Shipyard, the app name) and the crew's voice. It posts a
  preview card with Try it; each person picks their own theme, can keep several, and goes back
  to the standard look by picking a color theme. Themes import and export as files, so other
  AIs can make them too. See docs/custom-themes.md.
- **Plain AI words by default**: the app now says Assistant, Agents, Chat, Routines and
  Projects. The ship words (Captain, Crew, Bridge, Watches, Shipyard) are one tap away in
  Settings > Appearance > Words. The setup guide has a new Style step that explains this and
  offers "Make my own", which opens the theme chat when setup ends. Existing crew names are
  unchanged; a coordinator still named "Captain" shows as "Assistant" in the plain style.
- **Theme building works with small local models**: the build guide is now nine short steps
  with exact questions and an example to copy, and `save_theme` fixes sloppy input instead of
  refusing it (color names, missing fields, a logo wrapped in code fences) and says what it
  changed.
- **Codex engine**: a third Engine choice, Codex (your ChatGPT plan). Shipmate runs the
  official, unmodified `codex` CLI (included in the image) for that crew member, signed in once
  with `docker exec -it shipmate codex login --device-auth`; Shipmate never sees the login. Pick
  a `codex/<model>` model and how much Codex may do (read only, edit its folder, or anything).
  Shipmate's own tools (memory, lists, the Captain's crew tools) reach it under the usual
  approvals; its own MCP servers and Shipyard projects stay on the other engines. Pictures it
  makes with Codex's built-in image tool show under its reply. In read only and edit modes Codex
  only sees its own folder (plus system folders), not the rest of `/data`. Signed in with an API
  key instead of ChatGPT, its use counts as API spend and towards caps.
- **Cursor engine**: a fourth Engine choice, Cursor (your Cursor plan). Shipmate runs the
  official, unmodified `cursor-agent` CLI for that crew member. It is too big for the image, so
  download it once with `docker exec -it shipmate install-cursor` (run it again to update) and
  sign in with `docker exec -it shipmate env NO_OPEN_BROWSER=1 cursor-agent login`; Shipmate
  never sees the login. Pick a `cursor/<model>` model and how much Cursor may do (read only,
  edit its folder, or anything). In read only and edit modes it gets no shell and cannot read
  the rest of `/data`. Shipmate's own tools reach it under the usual approvals; its own MCP
  servers and Shipyard projects stay on the other engines. Pictures it makes show under its
  reply. With `CURSOR_API_KEY` set, its use counts as API spend and towards caps.
- **Gemini CLI engine**: a fifth Engine choice, Gemini CLI. Shipmate runs the official, unmodified
  `gemini` CLI (in the image) for that crew member. It needs a Gemini API key (save it on the
  Providers page, kept encrypted, or set `GEMINI_API_KEY`) or a Gemini Code Assist work login
  (`docker exec -it shipmate env NO_BROWSER=true gemini`); Google AI Pro plans don't work with
  Gemini CLI. Pick a `gemini-cli/<model>` model (`auto`, `pro`, `flash` and others) and how much
  it may do (read only, edit its folder, or anything). In read only and edit modes it gets no
  shell and cannot read past its folder, including the CLI's own chat records. Shipmate's own
  tools reach it under the usual approvals; its own MCP servers and Shipyard projects stay on the
  other engines. A turn stops after 10 minutes. On an API key its use counts as API spend and
  towards caps, priced by the model that answered.
- **Helper agents (sub agents)**: tick "Let it start helper agents" in a crew member's
  settings (`helpers: true` in crew.yaml). On Shipmate (pi) it gets a `helper` tool that runs
  short-lived copies of itself side by side, with its tools and approvals, up to 8 per message;
  on Claude Code it allows Claude Code's own sub agent tool. Helpers spend from the same caps,
  and the Captain can turn them on with `edit_crew_member`.
- **Pick the engine**: crew settings now have an Engine choice, Shipmate (pi) or Claude Code
  (your Claude subscription), instead of switching only by picking a Claude model.
- **Crew questions you answer with a tap**: when a crew member needs your decision, it asks
  with `ask_person` and you get a card with its choices as buttons (plus "Something else" and
  Skip), on the Bridge, in Discord, Telegram and Slack, like ChatGPT and Claude do. The crew
  member carries on with your answer, and the question and answer stay in the conversation.
- **The Captain equips the crew, asking first**: new `equip_crew_member` gives a crew member
  MCP servers (installing catalog ones), tools, skills and Claude Code tools. It, installing a
  server, and any `edit_crew_member` change to what a crew member may do always wait for an
  Approve or Decline card with a plain summary, whatever the approval setting.
- **Simpler crew permissions**: Claude Code's options are in plain words, with a new
  "Allow all tools" (with a warning); its allowed tools, the approval lists and skills are
  checkboxes with an "Other" field instead of typed names; and "Allow all built-in tools" and
  "All installed servers" toggles replace the old "leave every box unticked" rule.
- **Sign-in never just sits there**: the sign-in cookie is marked https-only only when the
  browser actually came in over https, so signing in at a plain http LAN address works even when
  `SHIPMATE_URL` names the https one (before, the browser dropped the cookie and the form did
  nothing). If a browser still refuses the cookie, the sign-in page says so, and a server that
  never answers gets a "took too long" message instead of an endless spinner.
- **The crew default can be your Claude subscription**: Settings → General now offers the
  Claude subscription when it is signed in, and crew on the crew default then run on it. When the
  saved default is something this instance is not signed in to, the page says so and names what
  the crew use instead. Setting up with only the Claude subscription makes it the default too.
- **Phone and desktop layout fixes**: the daily briefing's time field on Watches no longer runs
  past the card on iPhone, Crew cards no longer run off the right edge on a phone, and the Bridge
  no longer scrolls far past the chat into empty space.
- **One container, one command**: the image now has Postgres built in. With no `DATABASE_URL`
  it starts its own database before Shipmate, keeps it in `/data/postgres`, and listens only
  inside the container, so `docker run … ghcr.io/addison16/shipmate:latest` (or one Unraid
  container) is a whole install. Set `DATABASE_URL` to keep using your own Postgres; existing
  installs carry on unchanged. Backups skip the database's raw files and restores leave them in
  place, and `shipmate restore` in a stopped container's volumes starts the built-in database
  for the restore. The Unraid template no longer needs a separate Postgres container.
- **The Captain sets people up**: ask the Captain to set someone up and it fills in their
  profile (diet, budget, timezone, schedule, notes), theme and spending cap, the household facts,
  and any crew member setting (model, backend, tools, MCP servers, skills, approvals, cap,
  visibility). Members can change only their own settings this way; owners and admins can set up
  anyone, and caps and renaming others stay with the owner. Edits keep the comments in
  `crew.yaml`. Unedited Captain standing orders are upgraded to mention this.
  The Captain can also put a crew member it recruited (or one imported) to work with
  `approve_crew_member`, which always shows you an approval card in the conversation first,
  whatever the Captain's approval settings, so no crew member starts work without a person's yes.
- **Crew settings**: a crew member's Manifest tab is now **Settings**, a form for everything in
  its `crew.yaml` (name, role, who can use it, what it runs on and its model, Claude Code
  options, built-in tools, MCP servers, skills, approvals and the monthly cap). **Edit file**
  switches to the raw YAML; both edit the same draft, and the form only rewrites the lines you
  change, so comments and keys it doesn't know about are kept.
- **Subscription use is not spend**: calls through the Claude Code CLI (on a Claude
  subscription) or a ChatGPT plan no longer count as cost or towards monthly caps. The Cost page
  shows real API spend apart from a "Saved by subscriptions" estimate of what that use would have
  cost at API prices, with a column per person, crew member and model, a daily chart and two new
  CSV columns (`billing`, `api_equivalent_usd`). A CLI signed in with an API key still counts as
  spend. Existing Claude Code and ChatGPT usage is moved over on upgrade.
- **Direct chats, reworked**: the Bridge opens on "Who would you like to talk to?", with the
  Captain and every crew member one tap away. "Chat with…" opens a searchable crew picker
  (arrow keys and Enter work). Each crew member keeps one chat with you: talking to them again
  continues it instead of starting another. The conversation list shows who each chat is with
  and the latest message, and a chat's header shows its crew member, what they do and a link to
  their settings. **Start fresh** (or typing `/new`) makes the crew forget the chat so far while
  the messages stay on screen below a divider. Unsent text is kept per chat when you switch.
  Crew member pages get a **Chat** button. On phones the crew sit in a row of avatars above the
  chat list, the picker opens as a bottom sheet, and Start fresh is an icon in the chat header.
- **Motion and polish**: pages fade in as you arrive, cards and lists rise in one after another,
  chat messages slide in from their side, and a crew member who is working shows bouncing dots
  instead of "typing…". Loading spots show shimmering placeholders, empty pages show an icon, a
  line of help and the next step, each page has its icon beside its title, and buttons, fields,
  dialogs and failure notices respond with small transitions. People whose device asks for
  reduced motion get none of it. On phones, buttons and cards show a pressed state, fields no
  longer zoom the page when tapped, the chat's Pin, Rename and Delete become icons so its title
  fits, and an installed app keeps the top bar, menu, message box, approvals, notices and the end of
  every page clear of the notch and the home indicator.
- **Simpler navigation**: the sidebar is down to six places (Bridge, Lists, Watches, Shipyard,
  Crew, Settings), each with a one-line hint of what it is for. Settings opens on an overview of
  every screen in four groups (You, Crew and tools, AI and cost, This Shipmate) with a filter box,
  and each screen keeps that list beside it. Press **Ctrl K** (**⌘K** on a Mac), **/**, or the
  Search button to jump to any page, setting or crew member by typing a few letters, such as
  "discord" or "password". Old links like `#/providers` still work. On phones, the five
  everyday places sit in a tab bar at the bottom, in thumb reach (hidden inside an open chat so
  the message box keeps the room).
- **Actions where you look for them**: every chat in the Bridge list has pin, rename and delete
  buttons on its row (rename happens in place), list cards have rename and delete, and each
  watch has edit and delete next to **Run now**, so nothing needs opening first to find them.
- **The Captain coordinates on Claude Code too**: a Captain running on a Claude subscription now
  hands your messages to the right crew member with `delegate`, like one on a provider. Crew on
  Claude Code also get Shipmate's own tools (memory, lists, `ask_captain`), served to the CLI by
  a small per-turn MCP endpoint over loopback and gated by the same approval rules. A Captain on
  Claude Code also answers crew members' `ask_captain` questions instead of declining.
- **One crew default model**: crew.yaml can say `model: default`, which means the crew default
  picked in Settings, and follows it when it changes. New crew, starters and recruits start on
  it. Settings has "Put everyone on the crew default" for existing crew, and each crew member's
  page has a model picker for giving one its own model.
- **Pick where a model runs, then which one**: model pickers are two dropdowns, a provider (or
  the Claude subscription, or the crew default) and then its models. Choosing a Claude
  subscription model for a crew member also moves it onto Claude Code, and the setup guide asks
  which Claude model the Captain should use.
- **Claude Code crew can read their own files**: crew on the Claude subscription were refused
  every tool in the default `dontAsk` mode ("Permission to use Read has been denied"). They may
  now read inside their working folder (not other people's private memory) and search or fetch the web out of the box, on top of their
  `cli.allowedTools`.
- **Only usable models**: the Providers page lists the models you can run with what is signed in
  or configured (including the Claude Code models when it is signed in), not every model pi
  knows. Model pickers leave out models nothing is configured for.
- **"What will you use Shipmate for?"**: the setup guide now opens by asking whether Shipmate is
  for home life, work or both, and tailors what follows. Work gets a short "basics" step (where
  you're based, working hours) with no family questions, and home keeps the household details
  behind an "Add more" button. The starter crew step suggests crew that match, with the rest
  listed underneath, and the Captain preview asks a work question for work. Two new starter
  crew for work: **Yeoman** (to-do list, email drafts, meeting prep) and **Lookout** (web
  research with sources). The answer is part of the household facts every crew member reads
  and can be changed in Settings.
- **Claude subscription in the setup guide**: when Claude Code is signed in, the model step can
  run the Captain (and the starter crew brought aboard next) on it and continue, instead of only
  offering "Next without a model". The Bridge no longer warns about a missing provider when the
  Captain runs on Claude Code. Copy buttons now work when Shipmate is opened over plain http
  (a LAN address), where browsers hide the clipboard API.
- **First-launch guide**: a new install walks the owner through a step-by-step, skippable setup
  after creating the account: connect a model (Ollama, ChatGPT plan, Claude subscription or an API
  key) and pick the crew's default, name the Captain and choose its personality (five presets or
  your own words, written into its CREW.md), home facts and theme, adding household members, a
  starter crew, notifications and chat apps, an optional Shipyard project, and a closing tour.
  It saves as it goes and resumes on the same step after a reload or sign-in; owners can run it
  again from Settings. Existing instances are not affected. People the owner adds later get a
  short welcome (profile, theme and notifications, tour) on their first sign-in.
- **Reverse proxies**: Shipmate believes `X-Forwarded-*` from proxies on the same machine,
  Docker networks and the LAN by default (`SHIPMATE_TRUST_PROXY` to change it), keeps the
  Bridge's WebSocket alive through proxy idle timeouts, and the Health page gains a **Web
  address** check that spots a `SHIPMATE_URL` that doesn't match the address in use or https
  that didn't reach Shipmate. Configs for Nginx Proxy Manager, SWAG, Traefik, Caddy, nginx and
  Cloudflare Tunnel in [docs/reverse-proxy.md](docs/reverse-proxy.md).
- **Configuration reference**: every environment variable and the `/data` folder layout in
  [docs/configuration.md](docs/configuration.md); the Unraid guide gains a "what goes where"
  table, custom network and reverse proxy steps, and the template an icon.

- **Push notifications** on phones and desktops (Web Push, no third-party account): approval
  requests, watch results, and crew replies while no tab is open. Turn them on per device in
  Settings → Notifications and choose what each device gets; **Send a test** checks them all.
  On iPhone and iPad, add Shipmate to the Home Screen first. See [docs/phone.md](docs/phone.md).
- **Approve or deny from the notification**: approval notifications have Approve and Deny
  buttons backed by a one-time token for that request and person, so they work without opening
  the app. Where buttons are not supported, a tap opens the request.
- **Typed approvals in chat bridges**: besides the buttons, answer an approval card in Discord,
  Telegram or Slack by typing `approve`, `deny` or `always` (or `yes` / `no`). Only the person
  who was asked can answer.
- **Photos and files in chat**: attach photos (or take one with the phone's camera), PDFs and
  text files on the Bridge. Photos go to the model as images; when a crew member's model cannot
  see images, a vision-capable model takes that message (pick it in Settings → Photos) and the
  chat says so. PDFs and text files are passed as text. Files show as thumbnails and chips in
  the conversation and only their uploader can open them.
- **Voice**: talk to the crew with the mic button and hear replies with the speaker button, or
  turn on **Hands-free** to have replies read aloud and your words sent as you speak. Speech
  runs through a provider you already have (OpenAI or OpenAI-compatible), your own speech
  server (local Whisper and Kokoro; an optional `voice` service ships in docker-compose behind
  the `voice` profile), or the browser's built-in voice. Set it up in Settings → Voice.
- **Light, Dark and Auto** appearance per user, saved to the account so it follows you to every
  device. Auto follows the device and switches live. Pick it in Settings or from the sidebar.
- **Color themes** with a nautical feel: Harbor (teal, the default), Open Sea, Coral Reef,
  Lighthouse, Kelp Forest and Admiral.
- Navigation icons, a filled highlight for the current page, and colored avatars for crew
  members on the Crew page and in chat.
- **The Captain's standing orders**: a fuller CREW.md on when and how to recruit crew (one
  specialty each, the smallest model and tool set that works, a clear CREW.md with a "when you
  are unsure" section), how to brief a delegate, and how to answer crew questions. Edit it on
  the Crew page. Installs whose Captain CREW.md was never edited are upgraded on boot.
- **`ask_captain`**: every crew member except the Captain can check with the Captain mid-task
  instead of guessing, so crew can run on cheaper models with the Captain's judgment on call.
  The question and answer show in the conversation like a hand-off.
- **Starter crew**: first-run setup (and **Crew → Add starter crew** later) offers ready-made
  crew members: Galley (meals and groceries), Purser (bills), Navigator (calendar, travel and
  weather), Tutor and Health Log. Each comes with its persona, the catalog MCP servers it needs
  and a starter watch that is created paused, and uses the default model from Settings.
- **Lists**: grocery, to-do, packing and bill lists as real objects with their own page and
  checkboxes, shared with the household or private. Crew read and update them with list tools
  (`show_lists`, `read_list`, `add_to_list`, `check_list_items`, `remove_from_list`,
  `create_list`) instead of keeping them in memory, and changes show up live in every open app.
- **Household profiles**: each person keeps their diet, budget, timezone, schedule and notes in
  Settings, and owners and admins keep household facts (home location, who lives here, kids'
  schedules). Every crew member gets them in a compact context section with the person's local
  time, plus `read_profiles` for the full text. A profile can be shared with the household so
  crew planning for everyone (meals, say) can read it; it is private by default.
- **Daily briefing**: a one-click watch on the Watches page that sends a morning summary: the
  weather, today's calendar (when the Navigator's calendar is connected; skipped otherwise),
  bills and to-dos due soon, and what the crew did overnight. Every crew member now has
  `get_weather` (Open-Meteo, no key needed; defaults to the household's home location),
  `due_soon` and `recent_activity`.
- **Conversation search and pinning**: a search box on the Bridge finds words and phrases across
  all of your own conversations (web, chat bridges and watch runs) with highlighted excerpts,
  using Postgres full-text search. Pin conversations to keep them at the top.
- **Share crew members**: **Export** on a crew member's page downloads one
  `.shipmate-crew.json` file with its crew.yaml, CREW.md and skills. Memory, sessions, granted
  approvals, spend caps and anything that looks like a key are left out. **Crew → Import** reads
  such a file or an https link (public hosts only, 512 KB at most), shows a preview with
  warnings, and brings the crew member aboard awaiting review, with its skills pending approval.
- **Issue-to-PR jobs**: assign an issue to the Shipwright from a project's Issues tab (or let a
  label or GitHub assignee start one). It works the issue on a branch, opens a draft pull
  request, follows CI and pushes fixes for failures up to a limit, then marks the pull request
  ready for review. Each job has a status card on the project page: working, PR open, CI
  running, CI red (attempt n), review, needs you, ready for review, gave up.
- **The Bosun**, a starter reviewer crew member. Turn it on per project and it reviews each job's
  pull request once CI is green, posting its review on GitHub; the Shipwright addresses blocking
  findings before the pull request goes to people.
- **GitHub webhooks drive the Shipyard**: signed deliveries start jobs from labelled or assigned
  issues, move jobs on CI results, route comments to the conversation, and run watches with the
  new "When something happens on GitHub" trigger. Projects without a webhook are polled. Project
  settings show the last delivery and can make a new secret.
- **Shipyard sandboxes without the Docker socket**: point the Shipyard at rootless Podman's
  socket, or at a Docker or Podman host elsewhere over TCP with TLS client certificates, from
  **Settings → Shipyard sandbox** (owner) or with `DOCKER_HOST`, `DOCKER_TLS_VERIFY` and
  `DOCKER_CERT_PATH`. **Test connection** says which engine answered or why it did not. The
  "Code cannot run right now" notice explains the options; see
  [docs/shipyard.md](docs/shipyard.md).
- **Bundled local models**: an optional Ollama service in `docker-compose.yml`, off by default.
  `docker compose --profile local-ai up -d` starts it and downloads a small starter model, so
  Shipmate runs with no API key at all. First-run setup and **Providers → Local model** find
  the Ollama server (address configurable, `SHIPMATE_OLLAMA_URL`), suggest a few small models
  that handle tools, download one with live progress, and set it up as the Ollama provider and
  the default model in one click. NAS templates and [docs/local-models.md](docs/local-models.md)
  cover running it on Unraid and TrueNAS and with a GPU.
- **Health page** for owners and admins: the running version, the latest GitHub release with
  its notes (cached, failure-tolerant, off with `SHIPMATE_UPDATE_CHECK=off`), and checks with
  a hint each for Postgres and migrations, every model provider (free requests only, never a
  model call), connected chat bridges, the Docker socket, free disk space and backup recency.
- **One-click update**: with the Docker socket mounted and a moving image tag, the owner can
  update after a confirm. A short-lived helper container (a one-shot Watchtower) pulls the
  image and recreates Shipmate's container with the same settings; the page reloads when the
  new version answers. Otherwise, and on Unraid and TrueNAS, it shows the commands to run.
- **Cost page for local models**: every model call now records how long the model took to
  answer. The Cost page shows average and p95 response time per person, crew member, watch and
  model, and the daily chart switches between cost, tokens and response time. When a month ran
  only on free (local) models it opens on tokens instead of a flat $0 line. The CSV export gains
  a `response_ms` column. Per-person metering and caps are unchanged.

## 1.0.0 — 2026-10-11

The first stable release. Phases 0 to 5 of [the build plan](docs/BUILD_PLAN.md) are done.

### Phase 5: subscription routes, Telegram and Slack, PWA

- **Sign in with ChatGPT**: use a ChatGPT plan as a model provider. The owner signs in once;
  tokens stay on the server, encrypted in the vault, and are renewed only right before a model
  call that needs one.
- **Claude subscription** through the official Claude Code CLI, which ships unmodified in the
  image; each person signs in themselves.
- **Telegram bridge** (long polling, no public URL needed): chats map to crew members, private
  chats go to the Captain, people link their account with a one-time code.
- **Slack bridge** (Socket Mode): each crew member posts in its channel under its own name and
  icon; direct messages go to the Captain.
- **Installable web app**: web app manifest, icons, and a small service worker that caches the
  app shell so the installed app opens offline. It never caches the API or the WebSocket.
- **Mobile**: slide-over navigation on narrow screens, a Bridge that fits a 375px phone, and
  tables that scroll inside their card instead of the page.
- Release images are tagged with semver on `v*` tags; `main` publishes `:edge`.

### Phase 4: OIDC, backups, cost ceilings, NAS templates

- OIDC sign-in (PKCE, state and nonce) with owner settings and an SSO button on the login page.
- Backup and restore from the server, on a nightly schedule, or with `shipmate backup` /
  `shipmate restore`; a fuller `shipmate doctor`.
- Monthly cost ceilings for crew members and watches, alongside the per-person caps; a cost
  page with a daily chart and CSV export.
- Unraid and TrueNAS SCALE templates; the `shipmate` CLI ships in the image.

### Phase 3: Discord and the Shipyard

- **Shipyard**: GitHub or local projects in `/data/workspaces/<slug>`. Commands run in a
  per-project sandbox container through the Docker socket, with none of Shipmate's secrets.
  Git tokens are passed per command and never stored. Approval-gated tools to push, open pull
  requests and comment; flows to plan, fix an issue, review a PR, triage and keep CI green.
  Signed GitHub webhooks route CI and review events back to the conversation that opened the PR.
- **Discord**: one bot per instance, a channel per crew member, each posting through a webhook
  under its own name. Accounts link with a one-time code; approval buttons work only for the
  person who asked.

### Phase 2: skills, watches, MCP, approvals, audit

- **Approval gates**: shell commands, acting MCP tools, new watches and MCP installs pause for
  the person who started the turn (allow once, always allow, deny). Every tool call is audited.
- **Skills** in Agent Skills format, per instance, person or crew member. Skills a crew member
  writes wait for approval.
- **Watches**: cron, interval, webhook and "after another watch" triggers, each run its own
  conversation with transcript, cost and status.
- **MCP**: install from the catalog, custom servers, encrypted secrets, per-crew assignment.
- Review fixes: watch turns respect caps, webhook URLs are shown only to their owner, trigger
  loops are rejected, concurrent runs of one watch are impossible.

### Phase 1: the Captain and the Bridge

- Accounts with owner, admin and member roles, cookie sessions, per-person monthly caps.
- Providers: API keys encrypted in the vault, Ollama and OpenAI-compatible servers with probed
  model lists.
- The Captain, seeded on first boot, recruits, edits, retires and delegates to crew members;
  every crew member is a folder (`crew.yaml` + `CREW.md`) mirrored to the database.
- The Bridge: streamed chat over a WebSocket with tool chips and visible hand-offs.
- Per-crew memory (shared and per person) and usage metered per person, crew member and model.
- Review fixes: private crew visibility, sockets re-check the account on every message,
  cap checks cannot race.

### Phase 0: scaffold

- pnpm monorepo (`@shipmate/core`, `db`, `providers`, `mcp-catalog`, `crew`, `cli`, server and
  web app), the Captain template, Dockerfile, compose files, CI, and the PolyForm Noncommercial
  1.0.0 license with a contributor agreement.

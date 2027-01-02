# Agents and the Assistant

Shipmate is a team of AI agents with one in charge. You can talk to any of them, but most of
the time you just talk to the **Assistant** and let it sort out who does what.

The words depend on your style (Settings → Appearance → Words). The plain style says
Assistant, Agents, Chat, Routines and Projects. The ship style says Captain, Crew, Bridge,
Watches and Shipyard. They are the same things; this guide uses the plain words.

- [The Assistant](#the-assistant)
- [Agents](#agents)
- [Starter agents](#starter-agents)
- [An agent's settings](#an-agents-settings)
- [Memory](#memory)
- [Tools, MCP servers and skills](#tools-mcp-servers-and-skills)
- [Questions and approvals](#questions-and-approvals)
- [Helper agents](#helper-agents)
- [Sharing agents](#sharing-agents)

## The Assistant

The Assistant appears first in **New chat**. Its original name is Captain, and you can rename
it in **Settings → General**. Here’s what it can do.

- **Hands work out.** It gives a job to the cheapest agent that fits, as a background task with
  a card in the chat, so you can keep chatting while it runs. When the agent finishes, the
  Assistant checks the result, sends it back with notes if something is missing (up to 3
  times), then tells you the outcome. See [background-tasks.md](background-tasks.md).
- **Recruits.** Ask for help with something no agent covers and it writes a new one: a name, a
  role, instructions, a model, the tools it needs. A new agent waits for your **Approve** before
  it starts work.
- **Equips and sets up.** It can give agents MCP servers, tools and skills, change their
  settings, and set up people (profile, theme, spending cap) and household facts. Anything that
  changes what an agent may do always shows you an approval card first. Members can only
  change their own settings this way; owners and admins can set up anyone.
- **Answers the other agents.** Any agent can stop and ask the Assistant (`ask_captain`) instead
  of guessing, so agents can run on cheaper models with the Assistant's judgment on call.
- **Builds themes and pets** with you in chat (see [custom-themes.md](custom-themes.md) and
  [pets.md](pets.md)).

Its standing orders are its `CREW.md`, which you can read and edit on its page under Agents.

### Full access

**[Connect a server](server-management.md#connect-with-the-wizard)** using the host terminal, then [check what the agent can see](server-management.md#3-verify-isolation-before-allowing-changes). Each server starts off for every
agent. Only the owner can grant access from the agent's Settings. Full access never enables
these tools or skips approval for a chat request. The owner can separately enable
[alerts, investigation and limited automatic recovery](server-management.md#monitoring-and-automatic-recovery)
for individual agents. An automatic start also needs local authorization on the connector.


The Assistant sets everyone else up, so it starts with **full access** (new installs, and
existing ones on their first start after updating). That means:

- every standard built-in tool, every MCP server that is set up, helper agents, and its own skills used
  right away;
- no approval cards for its standard tools. Giving *another* agent more access (recruit, equip,
  change tools or permissions) still asks you every time;
- its file tools can read and change each agent's `CREW.md`, `skills/`, `prompts/` and `pet/`,
  and the shared skill folders. It can read their `crew.yaml` but changes settings through its
  edit tool, so those approval cards still show. People's memories and chats are not files it
  can open;
- shell commands run as a limited user of their own, which can read agent files but can't
  change Shipmate's files or reach its keys, sign-ins (Codex's included), database, people's
  files, memories, chats or project checkouts. Outside the Docker image (no limited user) each command
  still asks first. In a project, commands run in the project's sandbox as before.

This applies on the OpenCode and Claude Code engines. Codex, Cursor and Gemini CLI keep their own
"What it may do" setting.

The trade-off: the Assistant acts without asking for anything that only touches its own work
and the agents' files, so a confused model can rewrite an agent's instructions or skills
without a card. To choose its access tool by tool again, untick **Full access** on its
Settings tab.

## Agents

Every agent is a folder under `/data/crew/<name>` with two files (plus its memory):

- `crew.yaml`: its settings (name, role, model, tools, servers, skills, approvals, cap, who can
  use it).
- `CREW.md`: its personality and instructions, in plain words.

You can edit both files on the agent's page or on disk. Changes stay in sync.

Choose **New chat** on the agent's page to start a separate conversation. You can have several
chats with the same agent, each with its own messages and draft. Open an earlier chat from the
list to continue it. **Start fresh** (or `/new`) resets the context within that chat and leaves
the messages on screen. The agent's saved [memory](#memory) still applies across chats.

An agent can be shared with the whole household or private to the person who made it (and
admins).

## Starter agents

Offered in the setup guide and any time under **Agents → Add starter crew members** (wording follows your style). Each comes with
the servers it needs and, for some, a routine that is created paused.

| Agent | For | Does |
| --- | --- | --- |
| Galley | home | Plans the week's meals around everyone's diets and keeps the grocery list |
| Purser | home | Keeps the bills list, tracks due dates, helps with the budget |
| Navigator | home | Reads the calendar, plans days and trips, checks the weather |
| Tutor | home | Explains, quizzes and helps with homework without doing it for you |
| Health Log | home | A private log of symptoms, medication, sleep and exercise |
| Yeoman | work | Keeps the to-do list, drafts emails and documents, preps meetings |
| Lookout | work | Researches a topic on the web and writes short briefs with sources |

Two more are always there for projects: the **Shipwright** (the coder) and the **Bosun** (the
reviewer). See [shipyard.md](shipyard.md).

## An agent's settings

The **Settings** tab on an agent's page is a form for everything in `crew.yaml`. **Edit file**
switches to the raw YAML; both edit the same draft, and comments are kept.

- **Who can use it**: everyone, or private.
- **Full access** (the Assistant only): see [Full access](#full-access). While it is on, the
  tool, server, skill and approval settings below are hidden because they don't apply.
- **Engine and model**: see [models-and-engines.md](models-and-engines.md). `model: default`
  follows the default model.
- **Built-in tools**: tick what it may use, or "Allow all built-in tools".
- **MCP servers**: tick from the servers you installed, or "All installed servers".
- **Skills**: tick which skills it has.
- **Approvals**: which tools always need your OK first.
- **Claude Code options** (Claude Code engine only): what Claude Code may do, in plain words,
  including "Allow all tools" (with a warning).
- **Helper agents**: see below.
- **Monthly cap**: the most it may spend in a month.
- **Pet**: an optional little creature on the message box. See [pets.md](pets.md).

## Memory

Agents remember things you tell them: some notes shared with the household, some just for
you. The **Memory** list on an agent's page shows them, and **Add** and **Edit** let you write a
note yourself or fix one it got wrong (shared notes need an admin).

Every agent also knows your **profile** (diet, budget, timezone, schedule, notes) and the
**household facts** (home location, who lives here, schedules), so nobody has to repeat
themselves. Keep yours under Settings → Profile and account. A profile is private unless you
share it with the household.

Private chats never save anything to memory. See [chat.md](chat.md#private-chat).

## Tools, MCP servers and skills

- **Built-in tools** every agent can have: memory, lists, weather, what is due soon, recent
  activity, web search and reading web pages, the document library, reminders and routines,
  pictures, questions to you and apps in the chat.
- **MCP servers** add more tools: calendars, email, files, a browser, home automation and so
  on. Common servers are bundled; the rest are one click away in the catalog under
  **Settings → MCP servers**, or add your own. Secrets are stored encrypted. Google Workspace
  has its own sign-in: [google-workspace.md](google-workspace.md).
- **Skills** (Settings → Skills) are know-how in the Agent Skills format, for the whole install,
  one person or one agent. Skills an agent writes itself wait for approval.

Agents are told to ask the Assistant when a tool or server they need is missing.

The ShipMate Docker image includes PyYAML for Python skill validators. Both the
Assistant's shell and the CLI account can run `python3`, `python3 -m pip`, `uv` and
`uvx`. Node scripts can use `require("yaml")` from an agent's folder. No extra
installation is needed to read YAML frontmatter. Shipyard projects use their own
sandbox images and dependencies.

## Questions and approvals

- **Questions** appear when an agent needs a decision. Tap a suggestion, type in the
  **Type my answer** box on the question and choose **Send answer**, or choose **Skip**.
  The agent continues in the same conversation. In Discord, Telegram and Slack, reply
  to the question with your own words or pick a suggestion.
- **Approvals**: consequential actions (sending, pushing, installing, changing an agent's
  permissions) wait for an Approve or Deny from the person who asked. Approve from the card, the
  phone notification, or by typing `approve`, `deny` or `always` in a chat app.
- Questions and approvals wait up to a day, so they are still there when you come back.
- Every tool call is in the **Audit log** (Settings → Audit log).

## Helper agents

Tick **Let it start helper agents** (`helpers: true`) and an agent can split a big job into
pieces. On Shipmate's engine it gets a `helper` tool that runs up to 8 short-lived copies of
itself side by side, with the same tools and approvals. On Claude Code it allows Claude Code's
own sub agents. Helpers spend from the same caps.

## Sharing agents

**Export** on an agent's page downloads one `.shipmate-crew.json` file with its settings,
instructions and skills. Memory, chats, approvals, caps and anything that looks like a key are
left out. **Agents → Import** reads such a file or an https link, shows a preview with
warnings, and adds the agent waiting for your review.

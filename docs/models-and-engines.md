# AI models and engines

Shipmate does not come with an AI of its own. The owner connects the ones you already have under
**Settings → Models and providers** (admins can also sign in to plans), and then every agent
picks one.

- [Ways to connect an AI](#ways-to-connect-an-ai)
- [Engines: what runs an agent](#engines-what-runs-an-agent)
- [Signing in to a plan](#signing-in-to-a-plan)
- [Picking models](#picking-models)
- [Backup models](#backup-models)
- [OpenRouter](#openrouter)
- [How much a chat can hold](#how-much-a-chat-can-hold)
- [Pictures](#pictures)

## Ways to connect an AI

| What you have | Pick on the Providers page | Engine it runs on |
| --- | --- | --- |
| An API key from Anthropic, OpenAI, Google, xAI or OpenRouter | Add a provider, paste the key | OpenCode |
| A model on your own hardware (Ollama, vLLM, LM Studio, llama.cpp, LocalAI) | **Local model**, or Add a provider → Ollama / Any OpenAI-compatible server | OpenCode |
| A ChatGPT plan (Plus, Pro, Business) | **ChatGPT plan** (Sign in with ChatGPT) | OpenCode |
| A ChatGPT plan, through OpenAI's own app | **Codex** card | Codex |
| A Claude plan (Pro, Max) | **Claude subscription** card | Claude Code |
| A Cursor plan | **Cursor** card | Cursor |
| A Gemini API key or a Gemini Code Assist work login | **Gemini CLI** card | Gemini CLI |

Keys are stored encrypted on your server and never shown again. Providers are shared by the
whole install; how much each person spends is tracked separately (see
[usage-and-costs.md](usage-and-costs.md)).

No AI at all yet? `docker compose --profile local-ai up -d` starts a bundled Ollama, and the
**Local model** card downloads a small model and sets it up in one click. See
[local-models.md](local-models.md).

## Engines: what runs an agent

An engine is the program that actually runs an agent's turn: reads your message, calls tools
and writes the reply. Each agent's **Settings** tab has an **Engine** field.

- **OpenCode** is the default for local models, API keys and ChatGPT plan sign-in.
  Shipmate embeds the [OpenCode AI library](https://www.npmjs.com/package/@opencode/ai)
  to run each turn and dispatch tools. It uses Shipmate's own tool permissions, sandbox,
  MCP servers, helper agents, context meter and Shipyard projects. There is no extra
  daemon, CLI login or OpenCode configuration file to set up.
- **Claude Code** runs the official `claude` app that ships unmodified in the image, signed in
  to your Claude plan. It can use the MCP servers you give it and work on projects; every shell
  command still runs in the project's sandbox with the usual approvals.
- **Codex** runs OpenAI's official `codex` app (in the image) on your ChatGPT plan. It can make
  pictures with its own image tool.
- **Cursor** runs the official `cursor-agent` app. It is too big for the image, so download it
  once with `docker exec -it shipmate install-cursor` (run it again to update).
- **Gemini CLI** runs Google's official `gemini` app (in the image) with a Gemini API key or a
  Gemini Code Assist work login. Google AI Pro plans don't work with Gemini CLI. A turn stops
  after 10 minutes.

All five get Shipmate's own tools (memory, lists, documents, web search, questions, pictures,
apps in the chat) under the same approvals. For Codex, Cursor and Gemini CLI you choose how much
the app may do: **read only**, **edit its own folder**, or **anything**. In the first two it sees
only its own folder, not the rest of `/data`. Codex, Cursor and Gemini CLI can't use Shipmate's
MCP servers or work on projects yet, and don't report how full their context is.

On upgrade, an omitted backend and `backend: pi` both select OpenCode. Use `backend: opencode`
in new crew files. Your chosen provider, model, backup models, permissions and sessions stay in place.
Shipmate retains the Pi libraries for reading and writing existing transcripts, managing
credentials and extensions, and running individual guarded tools. OpenCode runs the agent loop
and sends self-hosted model requests. Cloud models keep their existing provider connections.

Picking a model can move an agent to another engine. The model picker marks those choices, for
example "Claude subscription · switches to Claude Code", and the Engine field always shows the
engine the agent really runs on.

**Why not my Claude plan inside OpenCode?** Anthropic's terms don't allow other apps to use Claude
plan logins, so Claude plans always run through the official Claude Code app. To use Claude
models on OpenCode, add an Anthropic API key.

## Signing in to a plan

The Claude subscription, Codex and Gemini CLI cards have a **Sign in** button (owners and
admins). Shipmate runs the app's own official sign-in on the server and shows its link, plus
the code to type for Codex or a box to paste the code Claude or Google gives you. The login
stays in each app's own folder in `/data`; Shipmate never reads, copies or keeps it.

You can also sign in from a terminal: **Settings → Terminal** (owner only, off until turned on)
or `docker exec`:

```bash
docker exec -it shipmate claude                          # Claude subscription
docker exec -it shipmate codex login --device-auth       # Codex
docker exec -it shipmate env NO_OPEN_BROWSER=1 cursor-agent login   # Cursor
docker exec -it shipmate env NO_BROWSER=true gemini      # Gemini Code Assist
```

The **ChatGPT plan** card (for OpenCode) uses Sign in with ChatGPT in the browser.
Its tokens are stored encrypted and renewed only right before a model call that needs one.
Shipmate never sends requests just to keep a plan login alive.

If the browser ends on an unreachable `127.0.0.1:1455/auth/callback` page, paste the complete
address into the **ChatGPT plan** card. It must include `code`, `state` and the issued
`client_id`. Shipmate also accepts `localhost`, an encoded copy of the entire address, or
just its query parameters. A missing `client_id` means the registration is incomplete, not
that the code is missing; copy the full address or cancel and begin a fresh attempt from
this card. A callback from the separate Codex login is not interchangeable. Never share the
callback address or its values in a chat, screenshot or issue.

Use on a plan does not count as spend or toward spending caps. The Usage page shows what it
would have cost at API prices instead. An app signed in with an API key (for example
`CURSOR_API_KEY` or a Gemini API key) counts as normal spend.

## Picking models

Shipmate checks the ChatGPT plan and Codex CLI model lists separately at startup and every
15 minutes. Open pickers refresh every five minutes and when you return to the tab. New choices
appear without changing any agent's selected model. Only models offered to the signed-in account
can be discovered. The two accounts can have different lists.

For an immediate check, open **Providers** and choose **Refresh models** on the relevant card.
If the service is unavailable or returns no visible models, Shipmate keeps the last good list
or uses a fallback. Background checks send no chat prompts and do not renew the ChatGPT access
token. If it expired while idle, the next chat or an owner's manual refresh renews it and
checks again. Update the installed Codex CLI if it is too old for a new model.

- **The default model** (Settings → General) is what new agents and starters use. An agent set
  to `model: default` follows it when it changes, and **Put everyone on the crew default** moves
  existing agents over.
- **One agent's model**: the picker on the agent's page. Pickers are two steps: where it runs
  (a provider, a plan, or the default), then which model.
- Only models you can actually run are listed: the Providers page shows the models that are
  signed in or configured, newest first.
- The Assistant reads the same list (`list_models`) and can't save a model name that doesn't
  exist. An agent whose model stops working gets a note in the chat naming it.
- When an AI service has a short outage or is overloaded, Shipmate retries for about 90
  seconds. If it still fails, the chat says so in one line, with the raw error behind
  **More details**.

## Backup models

When a model reaches a usage limit, the next backup model answers instead. That covers a Claude
or ChatGPT plan's 5-hour or weekly limit, an API key's quota or rate limit, and credits that
have run out. A note in the chat says which model took over.

- **For everyone:** Settings → General → **Backup models**, under the default model. Pick up to
  three, in order.
- **For one agent:** its Settings tab → **Backup models**. If an agent has its own backups, it
  uses those instead of the ones in Settings.
- Backups can run on any engine. A Claude Code agent can fall back to Codex, to an OpenAI or
  OpenRouter key, or to a local model. A backup on a different engine gets a recap of the
  chat's recent messages, so it can pick up where the other model stopped.
- A model at its limit is skipped until the limit resets, so you only see the note once. When
  Claude Code or the error message says when the limit resets, Shipmate uses that time.
  Otherwise it waits an hour after a usage limit, or two minutes after a rate limit. After a
  restart, every model gets tried again.
- If every model is at its limit, the chat shows the last error as usual.

## OpenRouter

To try the [Free Models Router](https://openrouter.ai/docs/guides/routing/routers/free-router),
add a key under **Settings → OpenRouter**. If you have limited the list of models, include
`openrouter/free`. Choose it as your default under **Settings → General** or for one agent
on that agent's **Settings** tab. Choose a specific `:free` variant if you prefer a fixed model.

**Which model answered?** Under the agent's name, a line such as
`OpenRouter · demo/atlas:free via openrouter/free` shows the responding model first and the
route you chose second. This example uses a demo ID. If an agent makes several calls around
a tool, the live label can change. The saved reply keeps the model for the final call.
When the free or auto router gives no specific model ID, the reply says **model not reported**.
Old replies without this information stay unlabeled.

If you only want OpenRouter to check local answers, leave the answering model alone and
[choose a reviewer](local-models.md#choosing-a-reviewer). Expand **Review** on a reply to see
which model checked it. Each check can route separately. Usage and limits still track the
configured route.

**Settings → OpenRouter** (owners and admins) puts OpenRouter in one place:

- **Credits left.** OpenRouter only shares the balance with a management key, so add one there
  if you want to see it (optional).
- **What the key used** today, this week and this month, and the key's own limit if it has one.
- **A monthly limit for OpenRouter.** Once Shipmate has recorded that much OpenRouter spend this
  month, agents on OpenRouter models stop until next month. It works alongside people's and
  agents' own caps.
- **This month's spend** broken down by model, person and agent.
- **Models**: the live list from OpenRouter with prices, context size and picture support.
  Search it, filter it (free, sees pictures, uses tools) and tick the ones you want. Only ticked
  models show when choosing a model. Models OpenRouter added after your Shipmate version show
  "Needs an update".

No key saved yet? The page has an "Add your OpenRouter key" box.

## How much a chat can hold

Every model has a context window: how much of the chat it can read at once. Shipmate matches it
for you.

- Cloud models on OpenCode use the size from the provider catalog.
- Local models use the size the server reports (llama.cpp, vLLM, LM Studio and Ollama say so).
  If yours doesn't, set **Context size** on its provider card; otherwise Shipmate assumes 32K.
- Claude Code, Codex, Cursor and Gemini CLI manage their own.

Long chats are summarised before they overflow. A small ring in the chat header shows how full
the chat is (OpenCode and Claude Code only); tap it for the numbers and a
**Start fresh** link.

## How long a reply can be

Every model also has a longest reply (its output limit). A thinking model's thinking counts
toward it, so a long answer with a lot of thinking can run out of room partway.

- Cloud models on OpenCode use the limit from the provider catalog (for example 128K for
  Claude Fable 5).
- Local models default to **Model maximum**. Each request uses the smaller of the model’s
  reported output ceiling and the space left after the prompt, tools and a safety margin.
  When the server gives no output ceiling, ShipMate uses the available space. To remove
  a previously saved limit, clear **Longest reply (tokens)** under **Providers** and choose
  **Save sizes**. Enter a number if you want a shorter limit for that server.
- When a reply stops at the limit, the chat says so with a **Continue** button that asks for
  the rest.

## Pictures

Agents and pets can make pictures. Choose where pictures come from under
**Settings → Photos and voice → Pictures and pets**:

- an OpenAI or OpenAI-compatible key (counts toward spending caps),
- a local image server such as LocalAI,
- **Your ChatGPT plan (through Codex)**, which needs ChatGPT Plus or higher and Codex signed in
  with ChatGPT, or
- nothing, in which case pets are drawn as SVG and agents say where to set it up.

Agents on the Codex engine always use Codex's own image tool. When an agent's model can't see
photos you send, the vision model picked on the same page reads them, and the chat says so.

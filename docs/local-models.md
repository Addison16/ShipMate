# Local models with OpenCode

Shipmate can run entirely on your own hardware, with no API key and no cost per message, using
[Ollama](https://ollama.com). The `docker-compose.yml` ships an optional `ollama` service that
is off until you ask for it.

## Using an existing model server

OpenCode uses the local provider already saved in Shipmate. For a new llama.cpp, vLLM or
LM Studio server, choose **Providers → Add a provider → Any OpenAI-compatible server**.
Enter its base URL ending in `/v1`, using an address the Shipmate container can reach.
Choose the exact model ID the server lists, then select it for the crew member or as the
default under **Settings → General**. For a local Mistral 5 Nano Preview build, the model ID
can depend on the server alias and the file you loaded.

Use a chat template that supports tool calls. Ask the agent to read a known file in its
workspace and confirm you see the tool run before asking it to edit files. Set the context
size to the window actually loaded on the server if automatic detection is unavailable.

## One command

For a new install, first [download and review the Compose file](getting-started.md#install-with-ollama).
If you already have the file and configured its ports and volumes, run this from its folder.

```bash
docker compose --profile local-ai up -d
```

This starts Shipmate, Postgres and Ollama, and a one-shot `ollama-pull` container downloads a
starter model (`qwen3:4b`, about 2.5 GB) into the `ollama-models` volume. Pick another with
`SHIPMATE_LOCAL_MODEL`:

```bash
SHIPMATE_LOCAL_MODEL=qwen3:8b docker compose --profile local-ai up -d
```

Then open Shipmate. On a new install, first-run setup offers the model right after you create
the owner account: press **Use this model** and it is set up as the Ollama provider and as the
default model. On an existing install, open **Providers → Local model (Ollama)** as the owner.
From there you can also download other models (with progress) without touching a terminal.

Leave out `--profile local-ai` on later `docker compose` commands and the Ollama containers
are left alone; `docker compose --profile local-ai down` stops them too.

## Which model

Crew call tools (files, the web, MCP servers), so pick a model that supports tool calling.
The Providers page suggests a few that run on an ordinary home server:

| Model | Download | Notes |
|---|---|---|
| `qwen3:4b` | ~2.5 GB | A good first pick; about 4 GB of free memory |
| `llama3.2:3b` | ~2.0 GB | The lightest; simpler answers |
| `qwen3:8b` | ~5.2 GB | Noticeably better; 8 GB or more of free memory |
| `gpt-oss:20b` | ~14 GB | The strongest here; 16 GB of memory or a GPU |

Small local models are slower and less capable than the big hosted ones. A useful mix: keep
the Captain on a hosted model and give simple, high-volume crew members (a note taker, a
scheduled watch) the local one by setting `model: ollama/qwen3:4b` in their crew.yaml.

## Planning and checking answers

An owner can change **Settings → General → Local reasoning**. This applies to messages and
attachments in OpenCode chats on Ollama and custom OpenAI-compatible servers. Those servers
can include hosted endpoints that charge per request. Routines, delegated jobs, CLI engines and
chats using built-in cloud providers keep their normal behavior.

| Setting | What happens | Extra calls per message |
| --- | --- | --- |
| Auto (default) | Simple requests go straight to the agent. Multi-step requests get a checklist. Research, troubleshooting and complex work also get a review. | 0–4 |
| Thorough | Plan and review each eligible request, with one correction and recheck if needed. | Up to 4 |
| Off | Use the normal agent loop. | 0 |

In Auto and Thorough, an agent with **Browser** connected can open a URL and read
the current page, even on a follow-up like “Check the other one.” You can ask
“Can you browse?” without naming Playwright. Shipmate offers page controls when
you request them, once browsing starts or when a text lookup comes back empty.
The short tool guide describes only actions available in the current request.
Shipmate checks web citations against the address in a readable
snapshot, including redirects. The model can call `expand_tools` to see other
permitted tools for the rest of the turn. The same approval rules apply.

The provider can report tool support and thinking capability
during model discovery. Shipmate hides tools when the server reports no tool support
and reserves extra output space for reasoning models. When the server omits the
thinking flag, planning and review on the answering model also allow room for
reasoning. The owner's output limit still applies. Older tool output is shortened
in the request sent to the model.

For local chats, Shipmate checks how much room the model has to reply after
adding tools. If the definitions would crowd out the answer, it keeps a smaller
set, favoring named tools and relevant lookups. It aims to leave 1,024 tokens
or your configured output limit, whichever is lower. This also applies in **Off**
mode. It leaves your saved history and permissions intact. A long message or
history can still fill the window without any tools.

**Longest reply (tokens)** defaults to the maximum each model can use. ShipMate
checks the available space on every call, including after **More tools**.
If Basalt rejects a request before generation and gives an exact smaller
allowance, ShipMate resends that request once with the smaller limit. It keeps
the completed tool results. No Basalt configuration change is required.

For a single model on llama.cpp, Shipmate checks the active chat template
when the model listing is incomplete. An explicit per-model tool setting
takes priority. Refresh the model list under **Providers** after changing templates.

### Short HVAC questions

In **Settings → Profile and account → Anything else**, you can add your line of
work, for example “I work as an HVAC technician.” In a personal Auto or Thorough
chat, try **What does BAS stand for?** Shipmate can use your profile or recent
HVAC messages to add “In HVAC” to the question the model sees. The chat keeps
your original words. The hint covers common controls abbreviations such as
BAS, VAV and VFD. Naming a field in the question takes priority.

Private chats, groups and file uploads skip this hint. A separate reviewer
does not receive the extra profile hint. The answer itself can reveal the topic.

### Lookup limits and loop detection

The owner can change **Settings → General → Lookup limit per local reply** for
everyone on the instance. The choice applies to the next reply with local reasoning
set to **Auto** or **Thorough** on OpenCode. The default is **Standard**.
Upgrades preserve the owner’s saved choice.

| Mode | Lookups per reply |
|---|---:|
| Standard (default) | 32 |
| Extended | 128 |
| Developer | 512 |
| Unlimited | No fixed limit |

File reads, searches, document lookups and local preview retries count toward the
limit. Edits and shell commands do not use lookups. **Stop** is always available.

All four modes check for loops. Shipmate compares each successful tool request
and result with the last 12 successes. That catches an agent alternating between
the same two checks. A new request that succeeds or a new result from the same
command resets the streak. Shipmate still blocks identical failed calls and
limits repeated reads of the same file. Three blocks without progress or six
calls in a row that fail, get blocked or repeat earlier results end general lookups.

During coding work, Shipmate warns the agent as it approaches a limit and reserves
up to eight calls for pending edits and verification. A saved change allows checks with the
available shell or browser tools and delivery through an available `publish_app`.
During those eight calls the agent can reread files it just changed. Failed calls
also use the allowance. Steering and saving changes do not refill it.

The usual folder restrictions, approvals and duplicate checks still apply.
Shipmate never retries a write or command automatically. Auto reviews a turn after
a failed tool call or three results, even if it started as a simple question. Extra planning and review
calls run sequentially, each with a 60-second timeout, and count toward usage.
On OpenCode, the bundled Playwright browser can go up to three
minutes without reporting progress. If a check times out, inspect the current
page before doing anything else. The action may already have run.

When a local preview server is still starting, the agent can request the same URL
again after a connection error. This applies to HTTP and HTTPS previews on
`localhost`, `127.0.0.1` and `[::1]`. After a second connection failure, a final
visit requires a successful browser wait, file write, edit or shell command.
The limit covers all paths and query strings on that origin. A successful visit
clears the connection failures. Each retry uses a lookup and goes through normal
approval checks. Shipmate never replays a click or a shell command on its own.

If a step fails, expand **Tool calls** and select **Plan** or **Review**. New replies
show the reason alongside the model name, including timeouts, output limits and
invalid responses. A failed plan lets the agent continue. If review cannot finish,
Shipmate keeps the original answer and explains why it could not check it.

### Building an app or game

In Auto, even a short request like “Make me a game” gets a plan. File and publishing
tools stay available when supported, permitted and within the context budget.
Shipmate checks completed app code, can try one correction, and checks the replacement
before showing it. The code check itself makes no model call. See
[planning and debugging](chat-apps.md#planning-and-debugging) for what to test in the browser.

### Completing one function

To try this, paste the following request into a local chat. Include the language
on the opening line of the code block.

````text
Complete this Python function. Keep the signature.

```python
def celsius(fahrenheit):
    """Convert Fahrenheit to Celsius."""
    ...
```
````

In **Auto**, a short request like this goes straight to the answering model, even with a
long docstring. Multi-step work, explicit verification and **Thorough** keep their usual
routing. **Off** skips these coding checks.

Shipmate checks the returned function locally before showing it. It can catch an
unfinished code block, a missing function or invalid syntax. For Python, it also checks
for empty stubs, apparently undefined names and a constant return that contradicts
a literal example in the request. It uses Python 3 in isolated mode for Python and
esbuild for JavaScript and TypeScript.
The Docker image includes both. For other installs, make sure `python3` is available
or set `SHIPMATE_PYTHON` to the interpreter path.

A clean direct answer needs no reviewer call. If the check finds a problem, Shipmate
can ask for one repair and check it again before a fresh review. For a direct task
these calls stay on the answering model. An unsuccessful repair leaves the original
draft marked **Unverified**. An answer cut off at the output limit keeps the usual
**Continue** option and skips review.

These checks parse the code without running it. A valid function can still give the
wrong answer. For a behavior check, ask the agent to run your tests in a Shipyard
project with its usual sandbox and tool approvals. If you ask Shipmate to run tests,
it flags claims that they passed when it saw no successful command or test tool result,
even if planning failed. A successful command alone cannot prove the code works.

### Continuing a task

A local plan has two to five steps with a check for each. Shipmate records whether it
observed a matching action, whether it failed or whether it is still pending. A tool
returning successfully cannot establish that the whole job is complete. The reviewer
can check the result against the request. Shipmate discards placeholder text, duplicate tasks
and malformed plans. App builds use a built-in checklist when planning fails. Other tasks skip the missing checklist.
Existing checks from a relevant follow-up remain available.

In a personal chat, try **Continue** to revisit open checks from the last planned reply.
Shipmate stores short task descriptions, checks and status in the reply's metadata.
Follow-ups such as **What about AV7?** can use recent equipment IDs, measurements,
corrections and reported failures. The assistant reads up to five relevant user reports
from the last 18 messages. Say **New job** to start a new troubleshooting case. This
resets the extra case context. Start a new chat for a completely separate history.
Private chats, groups and attachment turns skip this carryover.

### Choosing models by task

For a single GPU and one model, leave **Simple questions** and **Complex questions and research**
on **Assigned model**. The same model can plan, answer, review and correct in separate calls.
No second model needs to stay in memory.

If you already run several models, an owner can select a fast model for short questions and
a stronger one for research or diagnosis. Multi-step work in between stays on the assigned
model. Routing uses the current message and relevant follow-up context, even in Thorough mode.
Private chats and file uploads skip this optional routing.

These options are off by default and limited to configured Ollama and OpenAI-compatible
servers. A custom server can be remote. It receives the normal chat history and tools for
the selected turn. Private chats skip difficulty routing. If a selection is missing, Shipmate
keeps the assigned model. On a usage limit it tries the assigned model and then the existing
backup list, which may include cloud models.

### Choosing a reviewer

Under **Reviewer for local chats**, keep **Same model · fresh context** to run everything on one
model. The reviewer gets the request, answer and selected evidence. On the answering
provider it can also see relevant user reports and step checks. Review calls have no tools. A second look can catch a missing step or
an incorrect unit, but the same model can repeat its own mistakes.

To use a small second model, add it to a configured server and select it here. A text chat
model that can answer YES, NO or UNKNOWN is enough. It does not need tool support.

To use a free cloud reviewer, add an API key under **Settings → OpenRouter**. If you restrict
the model list, allow **Free Models Router** (`openrouter/free`) or a specific `:free` model.
Select it under **Settings → General** and save. The [free router](https://openrouter.ai/docs/guides/routing/routers/free-router)
can choose a different free model on each request. A [specific free variant](https://openrouter.ai/docs/guides/routing/model-variants/free)
keeps the model choice fixed while available. Review calls honor Shipmate's OpenRouter limit.
If the route is unavailable, rate-limited or removed, the reply stays visible with a notice.
Shipmate never retries it on a paid route.

**Data sharing applies to everyone on this instance.** A different provider receives the current
request, answer, tool names, success or failure and short public web excerpts. The request and
answer may themselves contain sensitive information. Raw command output and saved document
excerpts stay with the original provider. Private chats and file uploads always use the answering model for review.

### Correction and research

Shipmate holds the final draft during review. A NO, UNKNOWN or failed citation check can
trigger one rewrite by the answering model, followed by one fresh review. Neither pass has
tools, so a correction cannot repeat a purchase, file edit or other action. A replacement
must pass review and the applicable citation checks. Otherwise Shipmate flags the original
draft. If the reviewer itself is unavailable, it shows a notice. A small context window or
a usage cap can prevent a pass. Model agreement does not prove a claim.

For a lookup, include the full model, revision and fault code or object ID. In eligible
personal chats, Shipmate can retrieve two passages from accessible saved documents.
It preserves hyphenated IDs and revision letters and checks for matches before ranking.
Strict matching can miss tables that identify the model only on a separate cover sheet.
In that case name the document and ask the model to open it directly.

For research, Shipmate can open a cited search result or try another returned result
when evidence is missing or conflicting. Recovery is limited to two reads from existing
search hits. It honors the tool policy and network checks. The reviewer cannot trigger
a new search or supply an arbitrary URL. Cited excerpts take priority over recent tool
output when space is limited. Shipmate sizes excerpts after encoding them for the
request, including quotes, line breaks and non-English text. It keeps the full
question and draft. If those alone leave too little room, it skips the review.

Shipmate checks explicit two-operand equations, some success claims, source IDs and
supported BACnet point readings against citations. For example, `AV7 is 99 volts` can
be challenged even if the reviewer says YES when the cited row says `AV7 is 1 volt`.
These checks cover common formats. They can miss prose, unusual units, conditions and
complex tables. Check the original page before acting on a technical answer.

The **read_web_page** tool accepts public text-layer PDFs up to 20 MB. Use `find` for
a short literal phrase or code, `page` for a physical page, and `from` for a character
offset on that page. A URL ending in `#page=3` also selects page 3. For long manuals,
searches inspect up to 2,500 pages or two million characters per read, subject to timeouts.
Image-only scans need a searchable copy. No OCR is included.

Cite a web manual with its exact returned URL, including `#page=N`. Cite a saved manual
as `Service guide.pdf (PDF page 3)`. Page numbers count physical sheets starting at 1,
including blank pages and covers. Printed numbering can differ. Saved PDFs are indexed by
page. Older indexes are rebuilt from the original on a matching search or read when possible.
Part numbers can change during reindexing. Attached PDFs use page labels too. Long
attachments can be reduced to selected excerpts. A local vision model can review the
photo it answered about. If a configured cloud model answers a photo instead, the
local passes do not run. Attachments are excluded from automatic solution memory.

### Learning from confirmed fixes

**Learn confirmed solutions** is on by default. Owners can turn it off under
**Settings → General**. Updates preserve a previously saved **Off** setting.

With local reasoning enabled, reply **That worked** or **That fixed it** directly after a
successful local answer. For multiple suggestions, specify what worked, for example
**That worked, I reset the dashboard layout.** Shipmate can then save only that action
with the question. It skips ambiguous multi-item lists. A past fix is a lead for that
person and crew member. A reviewer’s YES, a generic thanks or a partial success cannot
trigger saving. Private chats, groups, attachments and unresolved reviews are excluded.

Keep sensitive material out of saved fixes. The filter skips common credentials, addresses
and very long exchanges, but it cannot catch every secret. A later related question can
bring one matching fix into the answering model's temporary context. The agent must check
it against current evidence. This changes memory without training the model. You can edit
or delete entries named `solution-…` in the crew member's **Memory**. Turning learning off
stops automatic saving and suggestions while retaining existing entries.

## Benchmarking a local model

From a source checkout, run `pnpm build` and `pnpm bench:local`. The latter runs 50
offline checks for routing, identifiers, citations, point values and arithmetic.
It needs no model, database or API key. `pnpm check` includes it.

For a separate evaluation with real inference, point the following commands at your
own OpenAI-compatible server. Replace the example model ID with the exact ID it serves.

```bash
export BENCH_BASE_URL=http://localhost:11434/v1
export BENCH_MODEL=your-model-id
export BENCH_WINDOW=16384
BENCH_MODE=off pnpm --silent bench:model > off.jsonl
BENCH_MODE=auto pnpm --silent bench:model > auto.jsonl
```

Use `BENCH_KEY` only if required. The runner sends 50 synthetic questions and fixed
manual excerpts to the selected endpoint. Hosted endpoints can charge for all calls.
It exercises the local planner, draft, review and correction with one simulated
document tool. It has no access to your chats, documents, shell or app database.
It does not measure the full app, live retrieval, vision or GPU memory.

Compare the last JSON line for correct answers, unsupported numeric answers, flagged
drafts, errors, tokens, tool calls, duplicates and elapsed milliseconds. Inspect
individual outputs for formatting misses. The cases include wrong revisions, a
misleading premise, missing data, follow-ups and arithmetic. Hold model, quantization,
context window and server settings constant. To compare a previous Auto implementation,
copy the same `apps/server/bench/model.mjs` into a separate checkout of the earlier
revision, build it and run with `BENCH_MODE=auto`. Repeat runs to check variability.

## GPU

Ollama runs on the CPU by default. With an NVIDIA GPU and the NVIDIA Container Toolkit on the
host, uncomment the `deploy:` block under the `ollama` service in `docker-compose.yml`. See
Ollama's Docker docs for AMD (the `ollama/ollama:rocm` image).

## Ollama somewhere else

Already running Ollama on the host or another machine? Skip the profile and enter its address
on the Providers page (from inside the Shipmate container, the host is usually
`http://host.docker.internal:11434` on Docker Desktop, or the host's LAN IP on Linux; Ollama
must listen on more than localhost, `OLLAMA_HOST=0.0.0.0`). Set `SHIPMATE_OLLAMA_URL` to make
that the address Shipmate checks first.

## Cost page

Local models cost nothing per call, so the **Cost** page shows tokens and response times for
them, and opens its chart on tokens when a month ran only on free models.

# Local models with Ollama

Shipmate can run entirely on your own hardware, with no API key and no cost per message, using
[Ollama](https://ollama.com). The `docker-compose.yml` ships an optional `ollama` service that
is off until you ask for it.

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

An owner can change **Settings → General → Local reasoning**. This applies to text messages
without attachments in Pi chats on Ollama and custom OpenAI-compatible servers. Those servers
can include hosted endpoints that charge per request. Routines, delegated jobs, CLI engines and
chats using built-in cloud providers keep their normal behavior.

| Setting | What happens | Extra calls per message |
| --- | --- | --- |
| Auto (default) | Simple requests go straight to the agent. Multi-step requests get a checklist. Research, troubleshooting and complex work also get a review. | 0–4 |
| Thorough | Plan and review each eligible request, with one correction and recheck if needed. | Up to 4 |
| Off | Use the normal agent loop. | 0 |

Auto uses the wording, length and structure of the request. It also reviews planned tasks after
a tool failure or three tool results. The planner suggests two to five steps with a check for
each. Only the main agent can issue tool calls. The checklist drops out of context at the end
of the turn. Extra model calls run sequentially, each with a 60-second timeout, and count
toward usage. A missing or malformed plan leaves the agent free to answer.

### Choosing models by task

For a single GPU and one model, leave **Simple questions** and **Complex questions and research**
on **Assigned model**. The same model can plan, answer, review and correct in separate calls.
No second model needs to stay in memory.

If you already run several models, an owner can select a fast model for short questions and
a stronger one for research or diagnosis. Multi-step work in between stays on the assigned
model. The selection uses the wording and structure of each new message, even in Thorough
mode. Short follow-ups can be misclassified. Use models with tool support.

These options are off by default and limited to configured Ollama and OpenAI-compatible
servers. A custom server can be remote. It receives the normal chat history and tools for
the selected turn. Private chats skip difficulty routing. If a selection is missing, Shipmate
keeps the assigned model. On a usage limit it tries the assigned model and then the existing
backup list, which may include cloud models.

### Choosing a reviewer

Under **Reviewer for local chats**, keep **Same model · fresh context** to run everything on one
model. The reviewer gets the request, answer and selected evidence from this turn. It gets no
prior conversation, internal reasoning, plan or tools. A second look can catch a missing step or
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
excerpts stay with the original provider. Private chats always review with the answering model.

### Correction and research

Shipmate holds the final draft during review. A NO, UNKNOWN or failed citation check can
trigger one rewrite by the answering model, followed by one fresh review. Neither pass has
tools, so a correction cannot repeat a purchase, file edit or other action. A replacement
must pass review and the applicable citation checks. Otherwise Shipmate flags the original
draft. If the reviewer itself is unavailable, it shows a notice. A small context window or
a usage cap can prevent a pass. Model agreement does not prove a claim.

For manual lookups, diagnostics and sourced comparisons, the agent gets a task-specific
checklist. In one-on-one, non-private chats, Shipmate can retrieve two relevant passages
from documents the person can already access. It treats search snippets as leads. If a
research answer cites a search result without opening any pages, Shipmate can open one
matching result before review. This requires the page tool and follows its permissions,
public-address checks and redirect limits. The model still decides which searches to run.

The **read_web_page** tool accepts public text-layer PDFs up to 20 MB. Use `find` for
a short literal phrase or code, `page` for a physical page, and `from` for a character
offset on that page. A URL ending in `#page=3` also selects page 3. For long manuals,
searches inspect up to 2,500 pages or two million characters per read, subject to timeouts.
Image-only scans need a searchable copy. No OCR is included.

Cite a web manual with its exact returned URL, including `#page=N`. Cite a saved manual
as `Service guide.pdf (PDF page 3)`. Page numbers count physical sheets starting at 1,
including blank pages and covers. Printed numbering can differ. Saved PDFs are indexed by
page. Older indexes are rebuilt from the original on a matching search or read when possible.
Part numbers can change during reindexing. New PDF attachments also carry page labels,
although attachments skip the extra local reasoning passes.

### Learning from confirmed fixes

**Learn confirmed solutions** is on by default. Owners can turn it off under
**Settings → General**. Updates preserve a previously saved **Off** setting.

With local reasoning enabled, reply **That worked** or **That fixed it** directly after a
successful local answer. Shipmate saves the question and answer as a personal reference for
that person and crew member. A reviewer’s YES, a generic thanks or a partial success cannot
trigger saving. Private chats, groups, attachments and unresolved reviews are excluded.

Keep sensitive material out of saved fixes. The filter skips common credentials, addresses
and very long exchanges, but it cannot catch every secret. A later related question can
bring one matching fix into the answering model's temporary context. The agent must check
it against current evidence. This changes memory without training the model. You can edit
or delete entries named `solution-…` in the crew member's **Memory**. Turning learning off
stops automatic saving and suggestions while retaining existing entries.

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

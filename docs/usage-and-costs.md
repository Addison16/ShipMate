# Usage, costs and limits

Shipmate tracks every model call per person, agent, routine and model, so you always know who
used what. Everything here is under **Settings → Cost and usage** unless it says otherwise.

## Usage limits

The page opens on **Usage limits**:

- **Claude plan**: how much of your plan's limits is used, from what Claude Code reports while
  it replies.
- **ChatGPT plan**: read from Codex when you tap **Check**.
- **API spend this month** per provider (an API key, OpenRouter).
- **Your own monthly cap**, and how much of it is left.
- Your own servers (local models) show "no limits".

Nothing is sent to a provider just to check. Members see their own spend; owners and admins
see everyone's.

## Costs

- **Spend** by person, agent, routine and model, with a daily chart (cost, tokens or response
  time) and a CSV export.
- **Saved by subscriptions**: use on a Claude, ChatGPT or Cursor plan is not spend and doesn't
  count toward caps. The page shows what it would have cost at API prices instead.
- **Response time** per model (average and p95), handy for comparing local models. A month that
  ran only on free local models opens on tokens instead of a flat $0.

## Caps

Caps stop spending before it surprises you. When one is reached, the agent stops and says why.

| Cap | Where | Who sets it |
| --- | --- | --- |
| Per person, per month | Settings → Users | The owner |
| Per agent, per month | The agent's Settings tab | Whoever can edit the agent |
| Per routine, per month | The routine's form | Whoever made the routine |
| OpenRouter, per month | Settings → OpenRouter | Owners and admins |

Helper agents, background tasks, pictures made with an API key, and chats started from other
apps all count toward the cap of the person they ran for. In a group chat the cost counts for
whoever wrote the message.

## OpenRouter

Balance, the key's own usage and limit, spend by model, person and agent, and which models are
offered: see [models-and-engines.md](models-and-engines.md#openrouter).

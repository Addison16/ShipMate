# Discord, Telegram and Slack

Talk to your agents from the chat apps you already use. Set them up under
**Settings → Chat apps** (the owner connects each one; everyone links their own account). None
of them needs a public address for Shipmate, except that links in messages point at
`SHIPMATE_URL`.

What works in all three:

- Messages from accounts that aren't linked to a Shipmate person are ignored.
- Questions come as buttons; approvals come as buttons too, or type `approve`, `deny` or
  `always` (or `yes` / `no`). Only the person who was asked can answer.
- When the Assistant hands work out, you get the hand-over and the result as messages.
- Routine results and pictures agents make are posted there too.

## Discord

1. Create an application at <https://discord.com/developers/applications>, open **Bot**, copy
   its token, and turn on the **Message Content intent** (Privileged Gateway Intents). Without
   it the bot can't read what people write.
2. In Shipmate, open **Settings → Chat apps → Discord**, paste the token, use the invite link to
   add the bot to your server, then press **Sync channels**. Each agent gets a channel in a
   "Shipmate" category and posts there under its own name and picture.
3. Each person presses **Link Discord** and types `/shipmate link` with the code in Discord.

Added the bot before agents could post pictures? Use the invite link again so it may attach
files.

## Telegram

1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, pick a name and a
   username ending in "bot".
2. Paste the token BotFather sends back under **Settings → Chat apps → Telegram** and save.
3. For groups, send BotFather `/setprivacy`, pick the bot and choose **Disable**, so the bot
   sees every message in its groups.
4. Add the bot to a group and write something there. The group shows under "Chats the bot has
   seen"; connect it to an agent.
5. Each person links their account with the one-time code on the same page.

Direct messages to the bot go to the Assistant. A Telegram bot has one name, so each reply
starts with the agent who is speaking. Shipmate polls Telegram, so no public address is
needed.

## Slack

1. At <https://api.slack.com/apps>, choose **Create New App → From a manifest**, pick your
   workspace and paste the manifest shown under **Settings → Chat apps → Slack**.
2. Install the app to the workspace and copy the **Bot User OAuth Token** (`xoxb-…`) from
   OAuth & Permissions.
3. Under Basic Information → App-Level Tokens, make a token with the `connections:write` scope
   (`xapp-…`).
4. Paste both tokens and save. Socket Mode needs no public address.
5. Bind each agent to a channel. Public channels are joined automatically; invite the app to
   private ones first with `/invite @Shipmate`.
6. Each person links their account with the one-time code on the same page.

Direct messages to the app go to the Assistant. Set up before pictures? Add the `files:write`
scope and reinstall the app.

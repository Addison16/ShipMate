# Chatting

Everything you can do in **Chat** (the Bridge in the ship style), in the web app on a phone or a
computer. Discord, Telegram and Slack are covered in [discord-telegram-slack.md](discord-telegram-slack.md).

- [Who you talk to](#who-you-talk-to)
- [Writing and reading](#writing-and-reading)
- [Photos, files and voice](#photos-files-and-voice)
- [Things that open beside the chat](#things-that-open-beside-the-chat)
- [Keeping chats tidy](#keeping-chats-tidy)
- [Saved prompts](#saved-prompts)
- [Private chat](#private-chat)
- [Group chats](#group-chats)
- [Share a chat as a link](#share-a-chat-as-a-link)
- [Import chats from ChatGPT and Claude](#import-chats-from-chatgpt-and-claude)
- [Closing the app mid-reply](#closing-the-app-mid-reply)

## Who you talk to

Chat opens on "Who would you like to talk to?". Pick the Assistant (it hands work to the right
agent) or any agent directly. **Chat with…** opens a searchable picker; on a phone the agents
sit in a row of pictures above your chats. The chat header shows who answers, a link to their
settings, **Hands-free**, **Start fresh**, and a ⋯ menu.

**Start fresh** (or typing `/new`) makes the agent forget the chat so far. The messages stay on
screen below a divider.

## Writing and reading

- **Enter** sends on a computer (Shift+Enter for a new line). On phones and tablets Enter makes
  a new line and the Send button sends.
- Type while a reply is still coming and your message waits, then **sends when the reply is
  done**. Cancel puts it back in the message box.
- Replies show tables, checklists, colored code and links. Every message and every code block
  has **Copy**.
- Your newest message has **Edit** (puts it back in the box). The newest reply has **Try again**.
- Tool calls and hand-offs show as small chips; tap one to read it in full.
- Questions and approvals show as cards you tap (see [agents.md](agents.md#questions-and-approvals)).
- The ring in the header shows how full the chat is
  ([more](models-and-engines.md#how-much-a-chat-can-hold)).
- Agents can look things up on the web and in your documents. See
  [documents-and-web-search.md](documents-and-web-search.md).

## Photos, files and voice

Attach photos (or take one with the camera), PDFs and text files. Photos go to the model as
pictures; PDFs and text files as text. Only the person who uploaded a file can open it.

The mic button turns your speech into text, the speaker reads a reply aloud, and
**Hands-free** does both as you talk. Ask any agent for a picture and it shows on the reply.
Setup for voice and pictures: [phone.md](phone.md) and
[models-and-engines.md](models-and-engines.md#pictures).

## Things that open beside the chat

- **Apps.** Ask for an app, game, calculator or tracker and it shows up as an app card you can
  run, change, and give its own link. See [chat-apps.md](chat-apps.md).
- **Pages, SVG pictures, documents and long code** in a reply get an **Open** button. They open
  next to the chat on a wide screen and full screen on a phone, with Preview and Code views,
  Copy and Save. A page an agent wrote runs in a locked frame: it cannot reach Shipmate, your
  sign-in, or the internet.

## Keeping chats tidy

- **Search** finds words across all your own chats, with highlighted bits.
- **Pin** keeps a chat at the top. **Rename** and **Delete** are on the row and in the ⋯ menu.
- **Archive** folds a chat away under "Show archived". Writing in it brings it back.
- **Save as file** downloads the whole chat as Markdown.
- New chats get a short name from your first message.
- Long chats open on the newest 100 messages, with "Show earlier messages".
- **Routine** results show in the list under the routine's name; reply there to follow up.
  Chats started by [other apps](other-apps.md) are marked "Other app".

## Saved prompts

Keep messages you send often under **Settings → Saved prompts**, just for you or shared with
everyone. In any chat type `/` and a list opens above the message box; pick one and it lands in
the box, ready to edit and send. Typing more after the `/` narrows the list.

## Private chat

**Private chat** (under New chat) is for a one-off talk:

- The agent can't save anything from it to memory.
- It is left out of search and activity summaries, and can't be shared.
- It is deleted when you press **End chat**, or after an hour without use.

Limits: its cost still counts toward usage, a backup taken while it is open includes it, and
agents on Claude Code, Codex, Cursor or Gemini CLI keep their own record of the talk on your
server, which Shipmate doesn't remove. An app made in a private chat keeps its saved data in
your browser.

## Group chats

In a chat's ⋯ menu, **Add people** ticks who else in the household joins.

- They see everything in it, before and after, get replies as they are written, and can write
  too. It shows in their list tagged "Group".
- The agent answers whoever wrote last, with that person's permissions, and the cost counts as
  theirs. Questions and approvals go to that person only.
- Only the person who started it can rename, share or delete it or change who is in it. Anyone
  added can leave.
- Not for private chats or project chats.

## Share a chat as a link

In a chat's ⋯ menu, **Share link** makes a read-only link. Anyone with it can read the chat as
it was at that moment, without signing in: the words only, no files or tool details. Later
messages stay out until you press **Include new messages**. **Stop sharing** (or deleting the
chat) ends the link. Private chats can't be shared.

The link only works for people who can reach your Shipmate's address, so open Shipmate at its
public address before copying it.

## Import chats from ChatGPT and Claude

**Settings → Import chats**: pick the export `.zip` (or the `conversations.json` inside it).
Your old chats appear in your own list, marked "From ChatGPT" or "From Claude", with their
original dates.

- The file is read on your device and only the words are sent. Pictures, files and voice
  recordings are left out.
- Importing the same file twice adds nothing twice. Imports can go straight to Archived.
- Search finds them, and when you carry one on, the agent is shown the end of it.

To get the export: in ChatGPT, Settings → Data controls → Export data; in Claude, Settings →
Privacy → Export data. Both send you a download link by email.

## Closing the app mid-reply

Agents keep working on the server when you close the tab or the phone app. Open the chat again
and you see everything written so far, then it keeps streaming. If something goes wrong while
you are away, the reason is saved in the chat (with **More details**) and sent to your phone.
If Shipmate restarts mid-reply, the chat says the reply was lost.

# Apps in the chat

Ask an agent for something you can use, like "make me a tip calculator" or "a habit tracker
that remembers my checks", and the reply shows an app card. Tap **Open** to use it.

- **On a phone** it opens full screen. **On a computer** it opens beside the chat, and
  **Full screen** makes it bigger.
- **Code** shows how it is made, with Copy and Save.
- **Change…** puts "Change the … app:" in the message box. Finish the sentence and send it.
  The agent sends the whole app again under the same title, and it becomes the next version.
  Pick older versions from the version list.
- **Restart** starts the app again.
- If the app breaks, a red bar shows the error. **Fix it** puts the error in the message box
  for the agent.

## Research before building

Try **Build a GPU tycoon game with power bills, upgrades and saved progress.** For recognized
app requests in a personal chat, open these two entries above the reply.

- **Research plan** shows what to check before coding. A tycoon game needs production rates,
  upgrade costs and progress feedback. A calculator needs formulas, units and worked examples.
- **Design notes** keeps relevant page excerpts with their URLs, any selected attachment page,
  proposed decisions, open questions and checks to try. Use **Change…** or **Fix it** to reuse
  that app's notes in this conversation, even after building another app. **Continue** uses
  the preceding reply. Include “research again” in a change request to refresh the references.

When search and page reading are enabled, Shipmate runs two short searches for behavior and
interface design. These automatic queries use built-in public topic names and design terms.
The agent can use permitted tools to check specifics. Automatic research respects crew permissions
and skips the web in private and group chats or when you specify **offline** or **no web**.
With missing or inaccessible references, the notes flag the gaps and the agent is asked to
clarify important unknowns. The app itself still runs offline.

On Shipmate's built-in engine, a successful read can add one short, metered call to the answering
model to connect evidence with design decisions and tests. CLI engines and local models with
reasoning **Off** use excerpts and built-in checks directly. Source matches can be incomplete.
Check important assumptions and calculations against the original references.

## Local app agents

1. As owner, open **Providers** and expand **App building agents** on an Ollama or
   OpenAI-compatible server. Check each model you want to use. Every model starts off.
2. Choose **Sequential** to finish one feature at a time and pass the changes to the next
   agent. Choose **Parallel** to work on independent features simultaneously, with a maximum
   of two to six agents. The setting saves immediately.
3. In the crew member's settings, turn on **Let it start helper agents** if needed.
   Full access already includes this permission. Use that crew member and local model
   in a one-to-one chat, then ask for a new app.

Shipmate uses the answering model and its thinking level for each agent. After research,
the base agent drafts the smallest working app and splits the remaining work into features.
Shipmate checks the base code before launching a dedicated agent for each feature. Parallel
agents share the same starting version. The lead integrates the changes, handles any missing
work, debugs the result and delivers one app. Open **App agents** for status. The extra
requests count toward usage. Stopping the turn cancels outstanding drafts.

The agents have no tools or file access. They can work even if the model doesn't support
tool calls. The lead keeps the crew's usual permissions. Existing apps use the normal change
and repair workflow. Say **work alone** in a new build request to skip the automatic team.

Start with Sequential if the server's capacity is unknown. Parallel requests need more
memory. Shipmate respects reported inference slots, including llama.cpp's `total_slots`.
If a server rejects simultaneous requests as busy, it finishes that batch, retries rejected
features once in sequence and keeps the rest of that build sequential. A server can also queue
requests internally. If context is too small or the base code fails its check, the lead
continues on its own.

## Planning and debugging

Try **Make a game where I tap falling stars, save my best score and restart after three misses.**
Agents get instructions to plan the controls, screens and saved state, then check the main
interaction, edge cases and restart before delivery.

- **Plan** appears on recognized app requests when a local model uses Auto or Thorough.
  If the planner returns an unusable checklist, the agent gets a short built-in one.
- **App check** inspects app code in chat replies and file builds. It catches common
  syntax errors, missing scripts and stylesheets, and imports that cannot load offline.
  Open the check for details. An app with several code blocks can have an error in a later block.
- **Repair** can appear once on a completed local draft. Shipmate asks the answering
  model for a correction without giving it tools. A replacement must keep each app and
  its title, pass the code checks and receive a fresh review. If that fails, the original
  draft is marked **Unverified**. If the reply was cut off, use **Continue**.
- With local reasoning **Off**, a cloud provider or a CLI engine, the static check still
  appears for app replies without making an extra model call.

The checker reads the code without running it. For the example above, open the game, tap
a star, miss three, restart, and reload to check the best score. A passing code check
cannot establish that the scoring, controls or saved progress work. Use **Fix it** for
runtime errors and **Change…** to describe behavior you want corrected.

For a canvas game, try the offline preview at phone width before resizing it.
Open each screen for the first time and revisit it. Check that each new camera
uses the current canvas size. After switching views, wait for a rendered frame
and stable positions before reading coordinates. Check that the point falls
inside the visible canvas and that `document.elementFromPoint(x, y)` returns
the intended target. This catches controls hidden behind panels as well as
controls drawn outside the frame.

## Apps keep running

Close an app's panel, switch chats or go to another page of Shipmate, and the app keeps going:
a timer keeps counting, music keeps playing, a game carries on.

- **Running apps** shows above your chat list. **Open** brings an app back as it is, **Stop**
  ends it. **Stop** next to Close in an open app does the same.
- **Would you rather they pause?** Settings → Chat and apps → **Pause it**. A paused app stops
  where it is (timers, animation and sound) and picks up from there when you open it again.
- Up to 4 apps stay open at once. Opening a fifth stops the oldest.
- **The limit:** this only works while Shipmate itself is open. Closing the browser tab or the
  phone app ends every app, and phones put a tab to sleep soon after you leave it. The app then
  starts again from what it saved, so ask the agent to "save progress" if a game should survive
  that. Agents are told to do this by default.
- The same page has **Open new apps by themselves** (on a computer, a new app opens beside the
  chat without a tap) and **Chats you share**, every chat that has a read-only link.

## Give an app its own link

Tap **Share** in an open app and **Make a link**. The app gets its own address on your
Shipmate, like `https://shipmate.example.com/apps/tip-calculator-x7k2m9p4qa`, and opens full
screen with no chat around it. On a phone, people can add it to their home screen.

- **Who can open it:** anyone who has the link, or only people signed in to this Shipmate.
- **Versions:** the link keeps the version you shared. After asking for changes, open the new
  version and tap Share, then **Update to this version**.
- **Stop sharing** turns the link off. **Settings → Shared apps** lists every app you share.
- Apps from private chats cannot be shared.
- People outside your home network can only open it if your Shipmate is reachable from the
  internet (see [reverse-proxy.md](reverse-proxy.md)). The link uses the address you opened
  Shipmate at, so open Shipmate at its public address before copying a link to send.
- **Behind Authelia, Authentik or another sign-in in front of Shipmate?** Links set to "anyone
  with the link" need `/apps/` to reach Shipmate without that extra sign-in, or visitors hit
  your login page instead of the app. Add a bypass rule for `/apps/` (in Authelia, an
  `access_control` rule with `policy: bypass` and `resources: ['^/apps/.*$']` for your Shipmate
  domain; see [Authelia's access control docs](https://www.authelia.com/configuration/security/access-control/)).
  Links set to "only people signed in" work either way. See
  [reverse-proxy.md](reverse-proxy.md#swag-linuxserverio).

A shared app is just as locked as in the chat. Each visitor's saved data stays in their own
browser.

## Bookmark and Home Screen icons

**On iPhone, open the app’s own link in Safari before bookmarking.** A bookmark for the Shipmate home address uses the homepage icon, even if you rename it after a game.

- Ask the agent to design a bookmark icon alongside the app. Share the new version to publish its design. Older apps without artwork get their own generated tile.
- In **Shared apps** or the app’s **Share** dialog, choose **Upload icon** to override it with a square PNG, JPEG or WebP. New builds keep your upload. **Reset** restores the app’s current design.
- The owner can choose **Use on homepage** to publish a separate copy for everyone, including visitors who are signed out. Stopping sharing leaves that copy in place. **Settings → Appearance** also accepts an upload or a logo from an AI-created custom theme. Reset there to restore the theme icons.
- Open the updated link and add the bookmark or Home Screen shortcut again if an old icon persists. Members-only icons require a signed-in browser.

For file builds, `publish_app` accepts an optional `icon` with `svg` and a six-digit `accent` such as `#4338ca`. Inline HTML can include the following comment. JSX uses the same contents inside a block comment.

```html
<!-- shipmate-icon #4338ca <svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2L22 22H2Z"/></svg> -->
```

Use a viewBox and simple geometric shapes. Shipmate checks the mark, renders PNG sizes for tabs, Apple touch icons and the web manifest, and keeps each app’s launch address separate.

## Big apps, written as files

A big game or app does not fit in one reply: it gets cut off. For those, the agent writes the app
as files in its working folder (an `index.html` with its scripts, styles, pictures and sounds next
to it) and calls `publish_app` with the folder. The app then shows on the reply like any other,
with the same Open, versions, Code and Share.

The agent can call `publish_app` with `checkOnly: true` to build and check the folder without
creating an app, version or link. Publishing checks the current files again. If a required
script is missing or broken, the agent gets the error and can fix the files and retry.
A failed check leaves the previous version alone.

- Shipmate puts the files together into one page: scripts and styles are written into it (ES
  modules, JSX and TypeScript are bundled), pictures, sounds and fonts go inside, and files the
  code loads by name (`fetch("levels.json")`, `new Audio("hit.mp3")`) are found too.
- Up to 50 MB once put together (pictures and sounds count about a third more inside the app
  than as files). The owner can pick 10 to 200 MB under **Settings → Chat and apps → Big
  apps**. Bigger apps take longer to open, most of all on a phone. Only files inside the agent's
  own folder (or its Shipyard project) can go in, never hidden files.
- React is built in; other packages must be written into the app's own files.
- Publishing again with the same title makes the next version.
- Asked for its own page (for example "so I can add it to my home screen"), the agent publishes
  with `link`, and the app's link is made as soon as you see the reply: **Its own page** under
  the app has Copy link and Open. It is the same link as **Share** makes.
- Works on every engine, as long as the agent may write files. Shipmate's own engine and Claude
  Code can; Codex only when its crew settings let it change files (it is read-only by default).

## What apps can do

Apps run in a locked frame: they cannot reach the internet, Shipmate, your sign-in or your
files. Everything an app uses has to be inside it.

- A whole HTML page (a `html` code block), or a React component (a `jsx` block with
  `export default function App()`).
- React and Tailwind are built in. Pages that load them from a CDN still work, because those
  script tags are swapped for the built-in copies.
- `localStorage` works. What an app saves is kept in this browser, separately for each chat
  and app, up to 512 KB. It is not backed up and does not move to your other devices.
- Other libraries from the internet (chart libraries, fonts, pictures from other sites) cannot
  load. Ask the agent to draw with SVG or canvas instead.

Every engine (Shipmate's own, Claude Code, Codex, Cursor, Gemini) is told how to write apps in
chats you read in the web app. Weaker local models may still forget a rule; "Fix it" usually
gets them there.

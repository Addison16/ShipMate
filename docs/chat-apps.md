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

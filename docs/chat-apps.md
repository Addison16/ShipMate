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

# Crew pets

The chat host’s pet sits on the message box, dances while the host replies and hops when the
reply lands. A helper’s pet joins only while that helper is working. Opening old messages
or starting fresh won’t bring earlier helpers back. Tap a pet to say hi.

Pets are optional and also appear on the Crew page. They keep still when your phone or
computer asks for reduced motion.

## Making one

Open a crew member, go to **Settings**, and tap **Make a pet with Captain** (or just ask the
Captain on the Bridge, for example "make Galley a pet"). The Captain follows a short written
guide (the `pet_guide` tool) that small self-hosted models can follow too:

1. Who gets the pet.
2. What creature (four ideas that fit the job, or your own).
3. Which style: cute and round, pixel art, cozy storybook or bold cartoon.
4. A name.
5. The Captain writes a one-sentence look and makes the pet (`make_pet`).
6. You see it in the chat and tap **Keep it**, **Try again** or **Change something**.

Pets are always original creatures. Ask for a Pokémon and you get an original creature in that
spirit, not a copy. Only owners and admins can make, hide or show pets, since the crew is
shared.

To hide a pet, untick **Show** on the crew member's Settings tab (or ask the Captain). The
picture is kept, so it can come back.

## Where pictures come from

Owners pick this under **Settings → Photos and voice → Pictures and pets**. The same choice
makes any picture someone asks a crew member for (the `make_picture` tool), shown on the reply.
With "The Captain draws them", the crew can't make other pictures.



| Choice | What happens |
| --- | --- |
| The Captain draws them (default) | The chat model draws the pet as a simple SVG. No setup, works with any model. |
| A provider | Uses an OpenAI or OpenAI-compatible provider's `/images/generations` and key. With OpenAI the default model is `gpt-image-1` (a few cents a picture). |
| An image server | Any OpenAI-style `/images/generations` server, such as [LocalAI](https://localai.io) running Stable Diffusion on your own hardware. Optional API key. |
| Your ChatGPT plan (through Codex) | Runs the official Codex CLI once per picture and uses its own image tool, so pictures count against your plan's Codex allowance (faster than text does). Needs ChatGPT Plus or higher, and Codex signed in with ChatGPT (`docker exec -it shipmate codex login --device-auth`). Pictures can take a minute or two. |

If a picture fails for any reason, the Captain is told why and draws the pet itself.

The ChatGPT plan choice only goes through Codex, OpenAI's own tool, and never touches the
ChatGPT sign-in itself. Crew on the Codex engine always use Codex's image tool directly.

Image models are asked for a sticker-style character on a plain background. Shipmate clears a
plain background so the pet stands on its own, and stores it small (384 pixels) so it loads fast
on phones.

## On disk

A pet lives in the crew member's folder:

```yaml
# /data/crew/galley/crew.yaml
pet:
  enabled: true
  name: Biscuit
  look: a round sea otter chef in brown and cream with a tiny chef's hat, cute and round style
  image: pet.png
```

The picture is `/data/crew/galley/pet/pet.png` (or `.svg`), and drafts from builds are kept in
`pet/drafts/` (the last 12). Drawn SVGs are checked before they are saved: only plain shapes and
gradients, no scripts, links, styles, text or embedded pictures. Pets are left out of crew
export files.

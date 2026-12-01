# People, sign-in and safety

One Shipmate is shared by a household (or a small team). Each person has their own login,
chats, memory notes, usage and settings.

## People and roles

Add people under **Settings → Users**.

| Role | Can |
| --- | --- |
| Owner | Everything, including providers and API keys, MCP servers, chat apps, single sign-on, backups and restore, the terminal, roles and caps. The first account is the owner. |
| Admin | Add, change and remove agents and skills, set other people up, see everyone's usage, sign in to plans, Health and updates. Only the owner can make admins. |
| Member | Chat with the agents shared with them, make routines, lists, saved prompts and themes, and change their own settings. |

People the owner adds get a short welcome (profile, theme, notifications, a tour) the first time
they sign in. Each person can have a monthly spending cap (see
[usage-and-costs.md](usage-and-costs.md)).

## Signing in

- **Password**, with a pause after wrong tries: five wrong passwords for one account from one
  address pause it for 15 minutes (30 from one address pause every account). Pauses are in the
  Audit log.
- **Sign-in codes (two-step)**: Settings → Profile and account → Sign-in codes. Add Shipmate to
  an authenticator app (tap on a phone, or scan the picture from a computer), and sign-in then
  asks for the app's code after your password. You get eight backup codes for a lost phone. The
  owner can turn codes off for someone on the Users page. Lost everything? See
  `SHIPMATE_SIGN_IN_CODES` in [configuration.md](configuration.md).
- **Single sign-on** (Settings → Single sign-on, owner): any OpenID Connect provider, such as
  Authentik, Authelia, Keycloak or Google. Register the redirect address shown on the page with
  your provider. Single sign-on is not affected by sign-in codes.
- **Signed-in devices** (Settings → Profile and account): see where you are signed in, sign one
  device out, or sign out all the others. Changing your password signs every other device out.

## Keys for other apps

Settings → Other apps makes a personal key so Siri Shortcuts, Home Assistant or a script can
message an agent. A key can only message agents and read the chats it started. See
[other-apps.md](other-apps.md).

## What agents may do

- Consequential actions wait for an **approval** from the person who asked. Changing what an
  agent may do always asks first, whatever its settings.
- **Project (Shipyard) commands** run in a separate sandbox container with none of Shipmate's
  secrets (see [shipyard.md](shipyard.md)).
- **Outside projects**, an agent that has the `bash` tool runs commands inside the Shipmate
  container itself. Its environment is stripped of Shipmate's secrets, but it is **not
  isolated**: it can read and change files in `/data`, including the key that unlocks saved
  passwords and API keys. Only give `bash` to agents you trust, keep it on the approval list,
  and read a command before you approve it.
- Apps and pages from chats run in a locked frame with no network and no access to Shipmate.
- Web reading refuses addresses on your home network.
- Every tool call, sign-in pause and terminal opening is in the **Audit log**
  (Settings → Audit log, owners and admins).

## Backups and restore

**Settings → Backups** (owner):

- **Back up now**, **Download**, and a **Nightly backup** with how many to keep.
- **Restore** puts a backup back. You type RESTORE to confirm; Shipmate first saves a backup of
  how things are now, then restores and restarts. It relies on the container restarting itself,
  which the compose file, the `docker run` line in the README and the Unraid template already do
  (`--restart unless-stopped`).
- From the command line: `docker exec shipmate shipmate backup` and `shipmate restore`. Check
  an install with `shipmate doctor`.
- `SHIPMATE_BACKUP_DIR` keeps backups on another disk.

## The web terminal

**Settings → Terminal** (owner only) is a shell on the Shipmate server in the browser, with
extra keys for phones. It is off until the owner turns it on, every opening is in the Audit
log, it closes after 30 minutes with no typing, and `SHIPMATE_TERMINAL=off` keeps it off for
good. Handy for signing in to Cursor or running `shipmate doctor` from your phone.

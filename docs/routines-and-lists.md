# Routines, reminders and lists

The everyday side of Shipmate: jobs that run on their own, reminders, shared lists, and what
every agent knows about your household. (Routines are called Watches in the ship style.)

## Routines

A routine sends a message to an agent on its own, and the answer comes back to you. Make one
on the **Routines** page, or just ask in chat ("every Monday at 8, plan this week's meals").
An agent asks for your OK before it creates one.

When it runs:

| Trigger | Runs |
| --- | --- |
| Once, at a set time | One time, then turns itself off |
| On a schedule (cron) | On a cron schedule, in your timezone |
| Every few minutes | Every N minutes |
| When a webhook is called | When something POSTs to its secret address (shown only to you) |
| After another routine finishes | Chains routines together |
| When something happens on GitHub | On events from a project (issues, pull requests, CI). See [shipyard.md](shipyard.md) |

Each run can start fresh or carry on the previous run's session. **Run now** runs it at once.

**Where the results go**: each routine's latest result shows in your chat list under the
routine's name, marked "Routine", and you can reply there to follow up. You also get an
in-app notice, a phone notification, and a message on Discord, Telegram or Slack if you linked
them. Every run keeps its transcript, cost and status on the Routines page.

Routines count toward the same spending caps as chats, and can have a monthly cap of their own.

## Reminders

Say "remind me in 20 minutes" or "remind me at 5pm" and the agent sets up a one-time routine.
A reminder that came due while Shipmate was off still runs when it starts, if it is less than
12 hours late.

## The daily briefing

**Daily briefing** on the Routines page is a one-tap morning summary: the weather, today's
calendar (when the Navigator's calendar is connected), bills and to-dos due soon, and what the
agents did overnight. Set the time and the agent, and it arrives each morning.

Weather comes from Open-Meteo (no key needed) for the household's home location.

## Lists

The **Lists** page holds groceries, to-dos, packing and bills as real lists with checkboxes,
shared with the household or private. Agents read and change them with list tools (the Galley
adds to the grocery list, the Purser keeps bills), and changes show live in every open app.

## Profiles and household facts

Under **Settings → Profile and account** each person keeps their diet, budget, timezone,
schedule and notes; owners and admins keep the household facts (home location, who lives here,
kids' schedules, what Shipmate is for). Every agent gets a short summary of these with your
local time, so nobody has to repeat themselves. A profile is private unless you share it with
the household.

## Notifications

Turn on push notifications per device under **Settings → Notifications** and choose what each
device gets: approvals (with Approve and Deny on the notification), routine results, and
replies while the app is closed. Each device can have **Quiet hours**. See [phone.md](phone.md).

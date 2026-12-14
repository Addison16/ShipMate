import {
  DISCORD_EVENTS,
  DISCORD_ISSUES,
  type DiscordEvent,
  type DiscordIssue,
  type DiscordPreferences,
  discordEvents,
  followsIssue,
} from "@shipmate/core";
import type { SecretVault } from "@shipmate/providers";
import { z } from "zod";
import { HttpError } from "../auth.js";
import { IncidentTracker, incidentKey, offlineFinding, type Reading } from "./monitor.js";

const webhook = z
  .string()
  .regex(
    /^https:\/\/discord\.com\/api\/webhooks\/[1-9]\d{15,19}\/[a-zA-Z0-9_-]{32,200}$/,
    "Paste the HTTPS webhook URL copied from Discord.",
  );
export const DiscordSettings = z.discriminatedUnion("mode", [
  z.object({ mode: z.enum(["critical", "all", "only"]), url: webhook.optional() }).strict(),
  z
    .object({
      mode: z.literal("custom"),
      events: z
        .array(z.enum(DISCORD_EVENTS))
        .max(DISCORD_EVENTS.length)
        .refine((events) => {
          const selected = new Set(events);
          return (
            selected.size === events.length &&
            DISCORD_ISSUES.every(
              ({ code }) => !selected.has(`${code}.cleared`) || followsIssue(selected, code),
            )
          );
        }, "Choose a warning or critical alert for each recovery."),
      url: webhook.optional(),
    })
    .strict(),
]);

export type StoredHook = DiscordPreferences & { ciphertext: string };
export function preferences(hook: DiscordPreferences): DiscordPreferences {
  return hook.mode === "custom" ? { mode: "custom", events: hook.events } : { mode: hook.mode };
}

// Only send fixed labels. Never forward finding text, targets, notes or logs.
const issues = new Map<string, DiscordIssue>(DISCORD_ISSUES.map((issue) => [issue.code, issue]));

export class DiscordAlerts {
  #incidents = new IncidentTracker();
  #selected: ReadonlySet<DiscordEvent>;
  #notified = new Set<string>();
  #abort = new AbortController();
  #pending = new Set<string>();
  #timer?: ReturnType<typeof setTimeout> | undefined;
  #next = 0;
  #nextTest = 0;
  #retryAt = 0;
  constructor(
    private readonly alias: string,
    private readonly hook: StoredHook,
    private readonly vault: SecretVault,
    private readonly failed: () => void,
  ) {
    this.#selected = new Set(discordEvents(hook));
  }

  close() {
    clearTimeout(this.#timer);
    this.#abort.abort();
    this.#pending.clear();
  }

  async test() {
    if (Date.now() < Math.max(this.#nextTest, this.#retryAt))
      throw new HttpError(429, "Wait before sending another Discord test.");
    this.#nextTest = Date.now() + 10_000;
    if (!(await this.#send("Test received", "Server alerts are connected.", 0x3184cf)))
      throw new HttpError(502, "Discord did not confirm delivery. Check the saved webhook.");
  }

  async digest(text: string) {
    if (!this.#selected.size || Date.now() < this.#retryAt) return false;
    return this.#send("Weekly health report", text, 0x147b80);
  }
  #reminders = new Map<string, number>();
  #quiet = "none";
  sample(reading?: Reading, quiet: "none" | "all" | "warnings" = "none", remindMinutes = 0) {
    if (quiet !== this.#quiet) {
      // Re-evaluate current conditions on leaving maintenance, without a backlog.
      this.#incidents = new IncidentTracker();
      this.#notified.clear();
      this.#pending.clear();
      this.#reminders.clear();
      this.#quiet = quiet;
    }
    if (quiet === "all") return;
    if (!this.#selected.size) return;
    // Track both levels even if only one is selected. An escalation into a muted
    // level or a missing reading must not announce that the issue cleared.
    const { raised, resolved } = this.#incidents.sample(
      reading?.findings ?? [offlineFinding],
      reading?.report,
    );
    const active = reading?.findings ?? [offlineFinding];
    const now = Date.now();
    for (const f of active) {
      if (f.severity === "info") continue;
      const key = incidentKey(f);
      const last = this.#reminders.get(key);
      if (raised.includes(f) || last === undefined) this.#reminders.set(key, now);
      else if (remindMinutes && now - last >= remindMinutes * 60000) {
        this.#reminders.set(key, now);
        raised.push(f);
      }
    }
    for (const f of raised) {
      if (quiet === "warnings" && f.severity !== "critical") continue;
      if (f.code === "offline") {
        if (this.#selected.has("offline")) this.#pending.add("Alert · Connector offline");
        continue;
      }
      const issue = issues.get(f.code);
      if (!issue || f.severity === "info" || !this.#selected.has(`${issue.code}.${f.severity}`))
        continue;
      this.#notified.add(incidentKey(f));
      this.#pending.add(`${f.severity === "critical" ? "Critical" : "Warning"} · ${issue.label}`);
    }
    for (const f of resolved) {
      this.#reminders.delete(incidentKey(f));
      if (quiet === "warnings" && f.severity !== "critical") continue;
      if (f.code === "offline") {
        if (this.#selected.has("online")) this.#pending.add("Recovered · Connector online");
        continue;
      }
      const issue = issues.get(f.code);
      if (
        this.#notified.delete(incidentKey(f)) &&
        issue &&
        this.#selected.has(`${issue.code}.cleared`)
      ) {
        this.#pending.add(`Cleared · ${issue.label}`);
      }
    }
    this.#flush();
  }

  // Batch new transitions instead of posting on every poll or losing a quick recovery.
  #flush() {
    if (this.#abort.signal.aborted || this.#timer || !this.#pending.size) return;
    const delay = Math.max(this.#next, this.#retryAt) - Date.now();
    if (delay > 0) {
      this.#timer = setTimeout(
        () => {
          this.#timer = undefined;
          this.#flush();
        },
        Math.min(delay, 2_000_000_000),
      ).unref();
      return;
    }
    this.#next = Date.now() + 30_000;
    const events = [...this.#pending];
    this.#pending.clear();
    const alert = events.some((e) => /^(Alert|Critical|Warning) · /.test(e));
    void this.#send(
      alert ? "Monitoring alert" : "Recovery",
      events.join("\n"),
      alert ? 0xe97446 : 0x14a993,
    ).then((ok) => {
      if (!ok && !this.#abort.signal.aborted) this.failed();
    });
  }

  async #send(title: string, description: string, color: number) {
    try {
      // Revalidate even after decryption. Never log a request, response or exception containing a token.
      const url = webhook.parse(this.vault.decrypt(this.hook.ciphertext));
      const response = await fetch(`${url}?wait=true`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([this.#abort.signal, AbortSignal.timeout(8000)]),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          allowed_mentions: { parse: [] },
          embeds: [
            {
              title: `Shipmate · ${this.alias} · ${title}`,
              description,
              color,
              footer: { text: "Open Servers in Shipmate for details" },
            },
          ],
        }),
      });
      if (response.status === 429) {
        const delay = Number(response.headers.get("retry-after"));
        this.#retryAt = Date.now() + (Number.isFinite(delay) && delay > 0 ? delay : 60) * 1000;
      }
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    }
  }
}

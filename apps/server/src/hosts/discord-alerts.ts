import type { SecretVault } from "@shipmate/providers";
import { z } from "zod";
import { HttpError } from "../auth.js";
import { IncidentTracker, offlineFinding, type Reading } from "./monitor.js";

const webhook = z
  .string()
  .regex(
    /^https:\/\/discord\.com\/api\/webhooks\/[1-9]\d{15,19}\/[a-zA-Z0-9_-]{32,200}$/,
    "Paste the HTTPS webhook URL copied from Discord.",
  );
export const DiscordSettings = z
  .object({
    mode: z.enum(["critical", "all", "only"]),
    url: webhook.optional(),
  })
  .strict();

export type StoredHook = { mode: z.infer<typeof DiscordSettings>["mode"]; ciphertext: string };

// Never forward finding text, targets, notes, host addresses, log data or version strings.
const labels = new Map(
  Object.entries({
    offline: "Connector offline",
    disk: "Low disk space",
    array: "Array fault",
    memory: "Memory pressure",
    load: "High load",
    cpu: "High CPU usage",
    failed: "Workload failure",
    unhealthy: "Failed health check",
    oom: "Out of memory",
    exit: "Unexpected exit",
    crash_loop: "Possible restart loop",
    restarting: "Repeated restarts",
  }),
);

export class DiscordAlerts {
  #incidents = new IncidentTracker();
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
  ) {}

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

  sample(reading?: Reading) {
    const findings = reading?.findings ?? [offlineFinding];
    const { raised, resolved } = this.#incidents.sample(
      findings.filter(
        (f) => this.hook.mode === "all" || f.severity === "critical" || f.code === "offline",
      ),
      reading?.report,
    );
    for (const f of raised) this.#pending.add(`Alert · ${labels.get(f.code) ?? "Server issue"}`);
    if (this.hook.mode !== "only")
      for (const f of resolved)
        this.#pending.add(
          f.code === "offline"
            ? "Recovered · Connector online"
            : `Cleared · ${labels.get(f.code) ?? "Server issue"}`,
        );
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
    const alert = events.some((e) => e.startsWith("Alert"));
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

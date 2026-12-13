import { randomUUID } from "node:crypto";
import { HttpError } from "../auth.js";
import type { Reading } from "./monitor.js";

export interface LogRequest {
  id: string;
  target: string;
  identity: string;
  policy: string;
  expires: number;
}

interface Waiting {
  request: LogRequest;
  active: () => Promise<boolean>;
  sent: boolean;
  finish: (text?: string) => void;
}

// A log response may only finish the originating owner request. It never enters
// the report, dashboard cache, chat tools, notifications, or activity history.
export class ContainerLogs {
  #waiting = new Map<string, Waiting>();
  constructor(private readonly latest: (id: string) => Reading | undefined) {}

  #allowed(host: string, target: string) {
    const last = this.latest(host);
    if (
      !last ||
      Date.now() - last.at >= 45_000 ||
      last.report.native ||
      !["docker", "unraid"].includes(last.report.platform)
    )
      return;
    const workload = last.report.targets.find((t) => t.name === target && t.logs);
    if (workload) return { identity: workload.identity, policy: last.report.policy };
  }

  read(host: string, target: string, active: Waiting["active"]) {
    const allowed = this.#allowed(host, target);
    if (!allowed) throw new HttpError(409, "On-demand logs are unavailable for this container.");
    if (this.#waiting.has(host))
      throw new HttpError(409, "Another log request is pending on this server.");
    return new Promise<{ text: string }>((resolve, reject) => {
      const timer = setTimeout(() => this.cancel(host), 35_000).unref();
      this.#waiting.set(host, {
        request: { id: randomUUID(), target, ...allowed, expires: Date.now() + 35_000 },
        active,
        sent: false,
        finish: (text) => {
          clearTimeout(timer);
          this.#waiting.delete(host);
          if (text === undefined)
            reject(
              new HttpError(
                409,
                "No logs received. Check the connection, container and Docker logging driver.",
              ),
            );
          else resolve({ text });
        },
      });
    });
  }

  async poll(
    host: string,
    result: { id: string; ok: boolean; text: string } | undefined,
    canSend: boolean,
  ) {
    const pending = this.#waiting.get(host);
    if (!pending) return;
    const { request } = pending;
    const active = await pending.active().catch(() => false);
    if (this.#waiting.get(host) !== pending) return;
    const current = this.#allowed(host, request.target);
    if (
      !active ||
      request.expires <= Date.now() ||
      current?.identity !== request.identity ||
      current.policy !== request.policy
    ) {
      pending.finish();
      return;
    }
    if (pending.sent) {
      if (result?.id === request.id) pending.finish(result.ok ? result.text : undefined);
      return;
    }
    if (canSend) {
      pending.sent = true;
      return request;
    }
  }
  cancel(host: string) {
    this.#waiting.get(host)?.finish();
  }
  close() {
    for (const pending of this.#waiting.values()) pending.finish();
  }
}

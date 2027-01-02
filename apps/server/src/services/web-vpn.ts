import { execFile } from "node:child_process";
import type { WebVpnSettingsDto } from "@shipmate/core";
import { z } from "zod";
import type { SettingsService } from "./settings.js";
import type { WebService } from "./web.js";

const KEY = "webVpn";
const UNAVAILABLE =
  "Web VPN unavailable. Check the VPN worker and search service. No direct connection was tried.";
const Mode = z.enum(["off", "all", "selected"]);
export const WebVpnSettings = z
  .object({
    mode: Mode,
    agents: z.array(z.string().min(1).max(128)).max(1000),
  })
  .strict()
  .refine(
    (v) => (v.mode === "selected" ? v.agents.length > 0 : !v.agents.length),
    "Choose agents only in Selected agents mode.",
  );

type WebTools = Pick<WebService, "search" | "read">;
type Job =
  | { op: "check" }
  | { op: "search"; query: string; limit: number }
  | {
      op: "read";
      address: string;
      from: number;
      page: number | undefined;
      find: string | undefined;
      official: boolean;
    };

export type WebMcp = "browser" | "fetch" | "web-search";

// Only fixed executables and a literal container name. No request, URL, query, provider
// credential or user-supplied command line is passed to Docker as an argument.
export function workerArgs(tool: WebMcp | "request") {
  return [
    "exec",
    "-i",
    "--user",
    "1500:1500",
    "--workdir",
    "/app",
    "shipmate-web-vpn",
    "node",
    "/app/dist/web-vpn-worker.js",
    tool,
  ];
}

function dispatch(job: Job, signal?: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error(UNAVAILABLE));
    const child = execFile(
      "docker",
      workerArgs("request"),
      {
        signal,
        timeout: 25_000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout) => {
        if (signal?.aborted) return reject(signal.reason);
        if (error) return fail();
        try {
          resolve(JSON.parse(stdout));
        } catch {
          fail();
        }
      },
    );
    child.stdin?.on("error", fail);
    child.stdin?.end(JSON.stringify(job));
  });
}

export class WebVpnService {
  #settings: WebVpnSettingsDto = { mode: "off", agents: [] };

  constructor(
    private readonly storage: Pick<SettingsService, "getJson" | "setJson">,
    private readonly send: typeof dispatch = dispatch,
  ) {}

  async load() {
    const stored = await this.storage.getJson<unknown>(KEY);
    if (stored !== null) {
      const saved = WebVpnSettings.safeParse(stored);
      // An unreadable policy must never silently unprotect the crew.
      this.#settings = saved.success ? saved.data : { mode: "all", agents: [] };
    }
  }

  get settings() {
    return this.#settings;
  }

  async save(input: WebVpnSettingsDto) {
    const next = WebVpnSettings.parse(input);
    next.agents = [...new Set(next.agents)];
    await this.storage.setJson(KEY, next);
    this.#settings = next;
    return next;
  }

  uses(slug: string) {
    return (
      this.#settings.mode === "all" ||
      (this.#settings.mode === "selected" && this.#settings.agents.includes(slug))
    );
  }

  async test() {
    try {
      if ((await this.send({ op: "check" })) === true) {
        return { ok: true, message: "VPN tunnel, private search and page reader are reachable." };
      }
    } catch {
      // Never return daemon stderr or a tool's response body to the client.
    }
    return { ok: false, message: UNAVAILABLE };
  }

  forAgent(slug: string, web: WebService): WebTools {
    if (!this.uses(slug)) return web;
    return {
      search: async (query, limit = 6, _using, signal) => {
        if ((await web.getSettings()).source === "off")
          throw new Error("Web search is turned off.");
        return (await this.send({ op: "search", query, limit }, signal)) as Awaited<
          ReturnType<WebService["search"]>
        >;
      },
      read: async (address, from = 0, page, find, signal, official = false) => {
        if (!(await web.getSettings()).readPages)
          throw new Error("Reading web pages is turned off.");
        return (await this.send(
          { op: "read", address, from, page, find, official },
          signal,
        )) as Awaited<ReturnType<WebService["read"]>>;
      },
    };
  }
}

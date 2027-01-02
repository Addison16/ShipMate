import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { z } from "zod";
import { WebService } from "./services/web.js";

const searchUrl = "http://127.0.0.1:8080";
const Job = z.discriminatedUnion("op", [
  z.object({ op: z.literal("check") }),
  z.object({ op: z.literal("search"), query: z.string(), limit: z.number() }),
  z.object({
    op: z.literal("read"),
    address: z.string(),
    from: z.number(),
    page: z.number().optional(),
    find: z.string().optional(),
    official: z.boolean(),
  }),
]);

async function ready(url: string) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw new Error("Service unavailable");
  await response.body?.cancel();
}

async function request() {
  let input = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    input += chunk;
    if (input.length > 256 * 1024) throw new Error("Request too large");
  }
  const job = Job.parse(JSON.parse(input));
  // Reuse the same URL, DNS pinning, redirect, PDF and size checks as a normal read.
  const web = new WebService({
    getJson: async <T>() => ({ source: "searxng", searxngUrl: searchUrl, readPages: true }) as T,
    setJson: async () => {
      throw new Error("Read only");
    },
  });
  switch (job.op) {
    case "check":
      await ready(`${searchUrl}/healthz`);
      await web.read("https://example.com/");
      return true;
    case "search":
      return web.search(job.query, job.limit);
    case "read":
      return web.read(job.address, job.from, job.page, job.find, undefined, job.official);
  }
}

async function serve(command: string, args: string[]) {
  const cwd = await mkdtemp("/tmp/shipmate-web-");
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command, args, {
        cwd,
        stdio: "inherit",
        env: { PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, SEARXNG_URL: searchUrl },
      });
      child.on("error", reject);
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("Tool stopped"))));
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function main() {
  // The gateway firewall protects open sessions during reconnects. Refuse new work
  // before that gateway has established a working tunnel, including after a reboot.
  if (
    process.env.SHIPMATE_WEB_WORKER !== "1" ||
    !networkInterfaces().tun0?.some((address) => !address.internal && address.family === "IPv4")
  ) {
    throw new Error("Tunnel missing");
  }
  const dns = (await readFile("/etc/resolv.conf", "utf8"))
    .split("\n")
    .filter((line) => /^\s*nameserver\s/.test(line));
  if (!dns.length || dns.some((line) => line.trim().split(/\s+/)[1] !== "127.0.0.1")) {
    throw new Error("Expected gateway DNS");
  }
  await ready("http://127.0.0.1:9999/");
  switch (process.argv[2]) {
    case "request":
      process.stdout.write(JSON.stringify(await request()));
      return;
    case "browser":
      return serve("/opt/web/node_modules/.bin/playwright-mcp", [
        "--isolated",
        "--headless",
        "--browser",
        "chromium",
        "--no-sandbox",
        "--executable-path",
        "/usr/bin/chromium",
      ]);
    case "web-search":
      return serve("/opt/web/node_modules/.bin/mcp-searxng", []);
    case "fetch":
      return serve("/opt/fetch/bin/mcp-server-fetch", []);
    default:
      throw new Error("Unknown tool");
  }
}

main().catch(() => {
  console.error("Web VPN worker could not complete the request.");
  process.exitCode = 1;
});

import {
  type JsonRpcMessage,
  McpClient,
  type McpTransport,
  StdioTransport,
} from "@earendil-works/pi-mcp";
import { afterEach, describe, expect, it } from "vitest";
import { McpPool } from "./mcp-pool.js";

/** A real server process: `whoami` says which process answered, `echo` repeats after a wait. */
const SERVER = `
const say = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
let hellos = 0;
if (process.env.BROKEN) { console.error("no such key"); process.exit(1); }
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") {
    hellos++;
    say({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "s", version: "1" }, instructions: JSON.stringify(params.capabilities) } });
  } else if (method === "tools/list") say({ id, result: { tools: [{ name: "echo", inputSchema: {} }] } });
  else if (method === "tools/call") {
    const a = params.arguments;
    if (params.name === "die") process.exit(0);
    const token = params._meta?.progressToken;
    if (token !== undefined) say({ method: "notifications/progress", params: { progressToken: token, progress: a.wait } });
    const text = params.name === "whoami" ? process.pid + ":" + hellos : a.text;
    setTimeout(() => say({ id, result: { content: [{ type: "text", text }] } }), a.wait ?? 0);
  }
});`;

let pool: McpPool;
let started: Array<{ cwd: string; env: Record<string, string>; transport: McpTransport }> = [];
const clients: McpClient[] = [];

function makePool(lingerMs = 50) {
  started = [];
  pool = new McpPool({
    lingerMs,
    start: ({ cwd, env }) => {
      const transport = new StdioTransport({
        command: process.execPath,
        args: ["-e", SERVER],
        env,
        stderr: "pipe",
      });
      started.push({ cwd, env, transport });
      return transport;
    },
  });
}

async function chat(
  name: string,
  pkg: string,
  { cwd = "/crew/a", env = {} }: { cwd?: string; env?: Record<string, string> } = {},
) {
  const client = new McpClient({ name: "t", version: "1", roots: [{ uri: `file://${cwd}` }] });
  clients.push(client);
  const entry = { name, config: { command: "x", args: ["-y", pkg], env }, source: "test" };
  await client.connect(
    pool.transports("/data/pi")(
      entry as Parameters<ReturnType<McpPool["transports"]>>[0],
      cwd,
      undefined,
    ),
  );
  return client;
}
const text = async (client: McpClient, name: string, args: Record<string, unknown> = {}, o = {}) =>
  ((await client.callTool(name, args, o)).content[0] as { text: string }).text;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close().catch(() => {})));
  await pool.close();
});

describe("shared MCP servers", () => {
  it("run once for every chat and give each chat its own answers", async () => {
    makePool();
    const [a, b] = await Promise.all([
      chat("fetch", "mcp-server-fetch"),
      chat("fetch", "mcp-server-fetch", { cwd: "/crew/b" }),
    ]);
    const c = await chat("fetch", "mcp-server-fetch");
    expect(started).toHaveLength(1);
    expect(started[0]?.cwd).toBe("/data/pi");
    // Started once, greeted once, and not told about the first chat's folder.
    expect(new Set(await Promise.all([a, b, c].map((x) => text(x, "whoami")))).size).toBe(1);
    expect(await text(a, "whoami")).toMatch(/:1$/);
    expect(a.instructions).toBe("{}");
    expect(await c.listTools()).toHaveLength(1);
    // All three clients number their requests alike; slower answers still find the right chat.
    const progress: string[] = [];
    const said = await Promise.all(
      [a, b, c].map((x, i) =>
        text(
          x,
          "echo",
          { text: `for ${i}`, wait: 60 - i * 20 },
          {
            onProgress: (p: { progress: number }) => progress.push(`${i}:${p.progress}`),
          },
        ),
      ),
    );
    expect(said).toEqual(["for 0", "for 1", "for 2"]);
    expect(progress.sort()).toEqual(["0:60", "1:40", "2:20"]);
  });

  it("stay up while a chat uses them, linger, then stop", async () => {
    makePool();
    const a = await chat("time", "mcp-server-time");
    const b = await chat("time", "mcp-server-time");
    const pending = a.callTool("echo", { text: "late", wait: 40 }).catch(() => "ended");
    await a.close();
    expect(await pending).toBe("ended");
    await wait(100);
    expect(await text(b, "echo", { text: "still here" })).toBe("still here");
    await b.close();
    const c = await chat("time", "mcp-server-time");
    expect(started).toHaveLength(1);
    await c.close();
    await wait(150);
    expect(pool.size).toBe(0);
    await chat("time", "mcp-server-time");
    expect(started).toHaveLength(2);
  });

  it("are kept apart by folder, by key and for servers that remember a chat", async () => {
    makePool();
    const files = "@modelcontextprotocol/server-filesystem";
    await chat("filesystem", files, { cwd: "/crew/a" });
    await chat("filesystem", files, { cwd: "/crew/a" });
    await chat("filesystem", files, { cwd: "/crew/b" });
    expect(started).toHaveLength(2);
    await chat("web-search", "mcp-searxng", { env: { KEY: "$one" } });
    await chat("web-search", "mcp-searxng", { env: { KEY: "!two" } });
    expect(started.slice(2).map((s) => s.env.KEY)).toEqual(["$one", "!two"]);
    await chat("browser", "@playwright/mcp@latest");
    await chat("browser", "@playwright/mcp@latest");
    // Someone's own server that happens to be called "fetch".
    await chat("fetch", "my-fetch");
    await chat("fetch", "my-fetch");
    expect(started).toHaveLength(8);
  });

  it("start again after stopping, and say why one would not start", async () => {
    makePool();
    const a = await chat("fetch", "mcp-server-fetch");
    const b = await chat("fetch", "mcp-server-fetch");
    await expect(a.callTool("die", {})).rejects.toThrow();
    await wait(20);
    expect([a.connectionState, b.connectionState]).toEqual(["closed", "closed"]);
    await chat("fetch", "mcp-server-fetch");
    expect(started).toHaveLength(2);
    const broken = { env: { BROKEN: "1" } };
    await expect(chat("weather", "mcp-weather-server", broken)).rejects.toThrow(/no such key/);
    expect(pool.size).toBe(1);
  });

  it("answers a question from the server once, by a chat that is connected", async () => {
    let receive: (message: JsonRpcMessage) => void = () => {};
    const sent: JsonRpcMessage[] = [];
    pool = new McpPool({
      start: () => ({
        start: async () => {},
        close: async () => {},
        send: async (m) => {
          sent.push(m);
          if ("method" in m && m.method === "initialize" && "id" in m) {
            receive({
              jsonrpc: "2.0",
              id: m.id,
              result: {
                protocolVersion: "2025-06-18",
                capabilities: {},
                serverInfo: { name: "s", version: "1" },
              },
            } as JsonRpcMessage);
          }
        },
        onMessage: (l) => {
          receive = l;
          return () => {};
        },
        onError: () => () => {},
        onClose: () => () => {},
      }),
    });
    const git = "mcp-server-git";
    await chat("git", git);
    await chat("git", git);
    sent.length = 0;
    receive({ jsonrpc: "2.0", id: 9, method: "roots/list" } as JsonRpcMessage);
    await wait(5);
    expect(sent).toEqual([
      { jsonrpc: "2.0", id: 9, result: { roots: [{ uri: "file:///crew/a" }] } },
    ]);
  });
});

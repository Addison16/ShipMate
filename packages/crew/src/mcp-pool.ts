import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { McpTransportFactory } from "@earendil-works/pi-coding-agent";
import {
  isJsonRpcNotification,
  isJsonRpcRequest,
  isJsonRpcResponse,
  JSON_RPC_ERROR_CODES,
  type JsonRpcErrorObject,
  type JsonRpcId,
  type JsonRpcMessage,
  McpConnectionClosedError,
  type McpTransport,
  StdioTransport,
  StreamableHttpTransport,
} from "@earendil-works/pi-mcp";

/**
 * Catalog servers that keep nothing between calls, so chats can share one process instead of each
 * starting its own. `anywhere` ones do the same whoever asks; `folder` ones depend on the folder
 * they start in, so only sessions in that folder share. The browser and sequential-thinking hold
 * one chat's pages and thoughts and are never shared. A custom server saved under one of these
 * names does not have the package, so it is not shared either.
 */
const SHAREABLE: Record<string, { package: string; scope: "anywhere" | "folder" }> = {
  fetch: { package: "mcp-server-fetch", scope: "anywhere" },
  time: { package: "mcp-server-time", scope: "anywhere" },
  "web-search": { package: "mcp-searxng", scope: "anywhere" },
  // Every process already reads and writes the same file; one process also keeps saves in order.
  memory: { package: "@modelcontextprotocol/server-memory", scope: "anywhere" },
  weather: { package: "mcp-weather-server", scope: "anywhere" },
  filesystem: { package: "@modelcontextprotocol/server-filesystem", scope: "folder" },
  git: { package: "mcp-server-git", scope: "folder" },
};

/** How long a shared server stays up after its last chat let go of it. */
const LINGER_MS = 60_000;
const STDERR_TAIL_CHARS = 2000;

type Params = Record<string, unknown>;
const asParams = (value: unknown): Params =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Params) : {};

/** One chat's connection to a shared server. To its MCP client it looks like a server of its own. */
class SharedConnection implements McpTransport {
  readonly #messages = new Set<(message: JsonRpcMessage) => void>();
  readonly #errors = new Set<(error: Error) => void>();
  readonly #closes = new Set<() => void>();
  readonly #join: () => SharedServer;
  #server: SharedServer | undefined;
  #closed = false;

  constructor(join: () => SharedServer) {
    this.#join = join;
  }

  async start(): Promise<void> {
    if (this.#closed) throw new McpConnectionClosedError();
    this.#server = this.#join();
    await this.#server.join(this);
  }

  async send(message: JsonRpcMessage): Promise<void> {
    if (this.#closed || !this.#server) throw new McpConnectionClosedError();
    await this.#server.send(this, message);
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#server?.leave(this);
    this.dropped();
  }

  onMessage(listener: (message: JsonRpcMessage) => void): () => void {
    this.#messages.add(listener);
    return () => this.#messages.delete(listener);
  }
  onError(listener: (error: Error) => void): () => void {
    this.#errors.add(listener);
    return () => this.#errors.delete(listener);
  }
  onClose(listener: () => void): () => void {
    this.#closes.add(listener);
    return () => this.#closes.delete(listener);
  }

  deliver(message: JsonRpcMessage): void {
    if (!this.#closed) for (const listener of [...this.#messages]) listener(message);
  }
  failed(error: Error): void {
    if (!this.#closed) for (const listener of [...this.#errors]) listener(error);
  }
  dropped(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const listener of [...this.#closes]) listener();
  }
}

/** A running server and the chats using it. Request ids are rewritten so chats never see each other's answers. */
class SharedServer {
  readonly #transport: McpTransport & { stderr?: string };
  readonly #onGone: () => void;
  readonly #sharesFolder: boolean;
  readonly #lingerMs: number;
  readonly #members = new Set<SharedConnection>();
  readonly #requests = new Map<
    JsonRpcId,
    { from: SharedConnection; id: JsonRpcId; progress?: JsonRpcId }
  >();
  #started: Promise<void> | undefined;
  /** The server's one answer to `initialize`, given to every chat that joins. */
  #hello:
    | { waiting: Array<{ from: SharedConnection; id: JsonRpcId }>; answer?: JsonRpcMessage }
    | undefined;
  #helloId: JsonRpcId | undefined;
  #announced = false;
  #nextId = 1;
  #linger: NodeJS.Timeout | undefined;
  #gone = false;

  constructor(
    transport: McpTransport,
    options: { sharesFolder: boolean; lingerMs: number; onGone: () => void },
  ) {
    this.#transport = transport;
    this.#sharesFolder = options.sharesFolder;
    this.#lingerMs = options.lingerMs;
    this.#onGone = options.onGone;
    transport.onMessage((message) => this.#receive(message));
    transport.onError((error) => {
      for (const member of [...this.#members]) member.failed(error);
    });
    transport.onClose(() => this.#end());
  }

  async join(member: SharedConnection): Promise<void> {
    clearTimeout(this.#linger);
    this.#members.add(member);
    this.#started ??= this.#transport.start();
    try {
      await this.#started;
    } catch (error) {
      this.#end();
      throw error;
    }
  }

  leave(member: SharedConnection): void {
    this.#members.delete(member);
    if (this.#hello) this.#hello.waiting = this.#hello.waiting.filter((w) => w.from !== member);
    for (const [id, request] of this.#requests) {
      if (request.from !== member) continue;
      this.#requests.delete(id);
      this.#post({
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: id, reason: "The chat ended" },
      });
    }
    if (this.#members.size || this.#gone) return;
    clearTimeout(this.#linger);
    // One that never answered is stuck; the next chat gets a fresh start instead of waiting on it.
    if (!this.#hello?.answer) {
      void this.close();
      return;
    }
    this.#linger = setTimeout(() => void this.close(), this.#lingerMs);
    this.#linger.unref();
  }

  async close(): Promise<void> {
    this.#end();
    await this.#transport.close().catch(() => {});
  }

  async send(from: SharedConnection, message: JsonRpcMessage): Promise<void> {
    if (this.#gone) throw new McpConnectionClosedError();
    if (isJsonRpcRequest(message)) {
      if (message.method === "initialize") return this.#initialize(from, message);
      const id = this.#nextId++;
      const params = message.params === undefined ? undefined : asParams(message.params);
      const meta = asParams(params?._meta);
      const progress = meta.progressToken as JsonRpcId | undefined;
      this.#requests.set(id, {
        from,
        id: message.id,
        ...(progress === undefined ? {} : { progress }),
      });
      try {
        await this.#transport.send({
          ...message,
          id,
          ...(progress === undefined
            ? {}
            : { params: { ...params, _meta: { ...meta, progressToken: id } } }),
        } as JsonRpcMessage);
      } catch (error) {
        this.#requests.delete(id);
        throw error;
      }
      return;
    }
    if (isJsonRpcNotification(message)) {
      if (message.method === "notifications/initialized") {
        if (this.#announced) return;
        this.#announced = true;
      } else if (message.method === "notifications/cancelled") {
        const params = asParams(message.params);
        const own = [...this.#requests].find(
          ([, r]) => r.from === from && r.id === params.requestId,
        );
        if (!own) return;
        this.#requests.delete(own[0]);
        await this.#transport.send({
          ...message,
          params: { ...params, requestId: own[0] },
        } as JsonRpcMessage);
        return;
      }
    }
    // Notifications, and the answer to something the server asked this chat.
    await this.#transport.send(message);
  }

  async #initialize(
    from: SharedConnection,
    message: JsonRpcMessage & { id: JsonRpcId; params?: unknown },
  ): Promise<void> {
    if (this.#hello) {
      if (this.#hello.answer) {
        const answer = { ...this.#hello.answer, id: message.id } as JsonRpcMessage;
        queueMicrotask(() => from.deliver(answer));
      } else this.#hello.waiting.push({ from, id: message.id });
      return;
    }
    this.#hello = { waiting: [{ from, id: message.id }] };
    this.#helloId = this.#nextId++;
    const params = asParams(message.params);
    const capabilities = { ...asParams(params.capabilities) };
    // The folder of whichever chat came first means nothing to the others.
    if (!this.#sharesFolder) delete capabilities.roots;
    await this.#transport.send({
      ...message,
      id: this.#helloId,
      params: { ...params, capabilities },
    } as JsonRpcMessage);
  }

  #receive(message: JsonRpcMessage): void {
    if (isJsonRpcResponse(message)) {
      if (message.id !== null && message.id === this.#helloId && this.#hello) {
        const waiting = this.#hello.waiting.splice(0);
        this.#hello.answer = message;
        for (const w of waiting) w.from.deliver({ ...message, id: w.id } as JsonRpcMessage);
        // A server that refused once is started again for the next chat.
        if ("error" in message) void this.close();
        return;
      }
      const request = message.id === null ? undefined : this.#requests.get(message.id);
      if (!request) return;
      this.#requests.delete(message.id as JsonRpcId);
      request.from.deliver({ ...message, id: request.id } as JsonRpcMessage);
      return;
    }
    if (isJsonRpcRequest(message)) {
      // Pings and folder questions: any chat gives the same answer.
      const [member] = this.#members;
      if (member) member.deliver(message);
      else
        this.#post({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: JSON_RPC_ERROR_CODES.methodNotFound, message: "Nobody is connected" },
        });
      return;
    }
    if (isJsonRpcNotification(message) && message.method === "notifications/progress") {
      const params = asParams(message.params);
      const request = this.#requests.get(params.progressToken as JsonRpcId);
      if (request?.progress !== undefined) {
        request.from.deliver({
          ...message,
          params: { ...params, progressToken: request.progress },
        } as JsonRpcMessage);
      }
      return;
    }
    for (const member of [...this.#members]) member.deliver(message);
  }

  #post(message: JsonRpcMessage): void {
    this.#transport.send(message).catch(() => {});
  }

  /** The server stopped, or is about to: every chat's next call opens a new one. */
  #end(): void {
    if (this.#gone) return;
    this.#gone = true;
    clearTimeout(this.#linger);
    this.#onGone();
    // Say why it never came up; the client only knows the connection closed.
    const stderr = this.#transport.stderr?.trim().slice(-STDERR_TAIL_CHARS);
    const error: JsonRpcErrorObject = {
      code: JSON_RPC_ERROR_CODES.internalError,
      message: stderr ? `Connection closed\n${stderr}` : "Connection closed",
    };
    for (const w of this.#hello?.waiting.splice(0) ?? []) {
      w.from.deliver({ jsonrpc: "2.0", id: w.id, error });
    }
    this.#requests.clear();
    for (const member of [...this.#members]) member.dropped();
    this.#members.clear();
  }
}

const expandHome = (value: string) =>
  value === "~" ? homedir() : value.startsWith("~/") ? join(homedir(), value.slice(2)) : value;

export interface McpPoolOptions {
  lingerMs?: number;
  /** Starts a server process; tests pass their own. */
  start?: (options: {
    command: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
  }) => McpTransport;
}

/** The MCP servers every chat's session connects through, sharing processes where that is safe. */
export class McpPool {
  readonly #servers = new Map<string, SharedServer>();
  readonly #lingerMs: number;
  readonly #start: NonNullable<McpPoolOptions["start"]>;

  constructor(options: McpPoolOptions = {}) {
    this.#lingerMs = options.lingerMs ?? LINGER_MS;
    this.#start = options.start ?? ((o) => new StdioTransport({ ...o, stderr: "pipe" }));
  }

  get size(): number {
    return this.#servers.size;
  }

  /**
   * `homeDir` is where servers shared by everyone start. Settings are used exactly as saved: pi's
   * own transports would read a secret with a `$` or a leading `!` as a variable or a command.
   */
  transports(homeDir: string): McpTransportFactory {
    return ({ name, config }, cwd, authProvider) => {
      if ("url" in config) {
        return new StreamableHttpTransport({
          url: config.url,
          ...(config.headers ? { headers: config.headers } : {}),
          ...(authProvider ? { authProvider } : {}),
        });
      }
      const share = SHAREABLE[name];
      const shared = share && config.args?.includes(share.package) ? share : undefined;
      const options = {
        command: expandHome(config.command),
        args: (config.args ?? []).map(expandHome),
        cwd: shared?.scope === "anywhere" ? homeDir : resolve(cwd, expandHome(config.cwd ?? ".")),
        env: config.env ?? {},
      };
      if (!shared) return this.#start(options);
      // Changed settings or keys make a new server; the old one goes with its last chat.
      const key = JSON.stringify([name, options]);
      return new SharedConnection(() => {
        const running = this.#servers.get(key);
        if (running) return running;
        const server: SharedServer = new SharedServer(this.#start(options), {
          sharesFolder: shared.scope === "folder",
          lingerMs: this.#lingerMs,
          onGone: () => {
            if (this.#servers.get(key) === server) this.#servers.delete(key);
          },
        });
        this.#servers.set(key, server);
        return server;
      });
    };
  }

  async close(): Promise<void> {
    await Promise.all([...this.#servers.values()].map((server) => server.close()));
  }
}

/** One pool for the whole Shipmate process. */
export const mcpPool = new McpPool();

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import zlib from "node:zlib";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import compress from "@fastify/compress";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { type ClientEvent, type ServerEvent, SHIPMATE_VERSION } from "@shipmate/core";
import { mcpPool } from "@shipmate/crew";
import { createDb } from "@shipmate/db";
import { coreServers } from "@shipmate/mcp-catalog";
import { sql } from "drizzle-orm";
import Fastify, { type FastifyReply } from "fastify";
import { ZodError, z } from "zod";
import { HttpError, type UserRow } from "./auth.js";
import { CLI_MCP_PATH, cliMcpRoutes } from "./cli-mcp.js";
import { discoverCodex } from "./codex-cli-turn.js";
import type { Config } from "./config.js";
import { HOST_INSTALLER, HOST_SETUP } from "./hosts/setup.js";
import { API_V1_PREFIX, apiKeyRoutes } from "./routes/api-keys.js";
import { approvalRoutes, DecisionSchema } from "./routes/approvals.js";
import { authRoutes } from "./routes/auth.js";
import { backupRoutes } from "./routes/backups.js";
import { claudeCliRoutes } from "./routes/claude-cli.js";
import { cliLoginRoutes } from "./routes/cli-login.js";
import { codexCliRoutes } from "./routes/codex-cli.js";
import { conversationRoutes, SHARED_PREFIX } from "./routes/conversations.js";
import { crewRoutes } from "./routes/crew.js";
import { cursorCliRoutes } from "./routes/cursor-cli.js";
import { discordRoutes } from "./routes/discord.js";
import { documentRoutes } from "./routes/documents.js";
import { fileRoutes } from "./routes/files.js";
import { geminiCliRoutes } from "./routes/gemini-cli.js";
import { healthRoutes } from "./routes/health.js";
import { hostedAppRoutes } from "./routes/hosted-apps.js";
import { HOST_METRICS, HOST_POLL, hostRoutes } from "./routes/hosts.js";
import { limitRoutes } from "./routes/limits.js";
import { listRoutes } from "./routes/lists.js";
import { localAiRoutes } from "./routes/local-ai.js";
import { logRoutes } from "./routes/logs.js";
import { mcpRoutes } from "./routes/mcp.js";
import { oidcRoutes } from "./routes/oidc.js";
import { onboardingRoutes } from "./routes/onboarding.js";
import { openrouterRoutes } from "./routes/openrouter.js";
import { petRoutes } from "./routes/pets.js";
import { profileRoutes } from "./routes/profiles.js";
import { promptRoutes } from "./routes/prompts.js";
import { providerRoutes } from "./routes/providers.js";
import { pushRoutes } from "./routes/push.js";
import { serverFileRoutes } from "./routes/server-files.js";
import { shipyardRoutes } from "./routes/shipyard.js";
import { skillRoutes } from "./routes/skills.js";
import { slackRoutes } from "./routes/slack.js";
import { taskRoutes } from "./routes/tasks.js";
import { telegramRoutes } from "./routes/telegram.js";
import { terminalRoutes } from "./routes/terminal.js";
import { themeRoutes } from "./routes/themes.js";
import { settingsRoutes, usageRoutes } from "./routes/usage.js";
import { userRoutes } from "./routes/users.js";
import { voiceRoutes } from "./routes/voice.js";
import { watchRoutes } from "./routes/watches.js";
import { webRoutes } from "./routes/web.js";
import { ServerLog } from "./server-log.js";
import { GOOGLE_CALLBACK_PATH } from "./services/google-oauth.js";
import { siteShell } from "./services/icons.js";
import { createServices } from "./services.js";

/** Routes reachable without signing in. */
const PUBLIC = new Set([
  HOST_METRICS, // Optional companion, authenticated with the same per-host bearer.
  HOST_POLL, // Authenticated with a per-host bearer token.
  HOST_SETUP, // One-time owner-issued pairing code in the Authorization header.
  HOST_INSTALLER, // Public release scripts only.
  "/api/auth/me",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/setup",
  "/api/meta",
  "/api/auth/oidc",
  "/api/auth/oidc/start",
  "/api/auth/oidc/callback",
  // Checked by its one-time state instead: Google may send the browser to another address.
  GOOGLE_CALLBACK_PATH,
]);
/** Prefixes reachable without signing in; each route checks its own credential (a token). */
const PUBLIC_PREFIXES = [
  "/api/hooks/",
  "/api/push/act/",
  API_V1_PREFIX,
  SHARED_PREFIX,
  CLI_MCP_PATH,
];

/** How often the Bridge's WebSocket is pinged, under common proxy idle timeouts (60 s). */
const WS_PING_MS = 25_000;

const ClientEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("send"),
    conversationId: z.string().uuid(),
    text: z.string().max(100_000),
    attachments: z.array(z.string().uuid()).max(8).optional(),
  }),
  z.object({ type: z.literal("abort"), conversationId: z.string().uuid() }),
  z.object({ type: z.literal("watch"), conversationId: z.string().uuid() }),
  z.object({ type: z.literal("warm"), conversationId: z.string().uuid() }),
  z.object({
    type: z.literal("approve"),
    approvalId: z.string(),
    decision: DecisionSchema,
    answer: z.string().max(4000).optional(),
  }),
]);

export async function buildApp(
  config: Config,
  options: {
    modelRuntime?: ModelRuntime;
    extraProviders?: string[];
    /** false = silent; "error" = only server errors (tests, so a surprise 500 shows its cause). */
    logger?: boolean | "error";
    /** Schedule watches (default on); tests run them by hand. */
    watches?: boolean;
    /** Stand-in for discord.js (tests). */
    discordPort?: import("./discord/port.js").DiscordClientPort;
    /** Stand-ins for the Telegram Bot API and Slack (tests). */
    telegramPort?: import("./telegram/port.js").TelegramPort;
    slackPort?: import("./slack/port.js").SlackPort;
    /** Stand-in for Open-Meteo (tests). */
    weather?: import("./services/weather.js").WeatherService;
    /** Stand-in for the Web Push services (tests). */
    pushFetch?: import("./push/webpush.js").PushFetch;
    /** Stand-in for speech services (tests). */
    voiceFetch?: import("./voice/service.js").VoiceFetch;
    googleFetch?: import("./services/google-oauth.js").GoogleFetch;
    /** Stand-in for OpenRouter's API (tests). */
    openrouterFetch?: typeof fetch;
    /** Stand-in for image models (tests). */
    petFetch?: import("./pets/service.js").PetFetch;
    /** What "restart Shipmate" does after a restore (tests). */
    restart?: () => void;
    /**
     * Shipmate's own log file (Settings > Logs). When given, the server's log lines are written
     * to it as well as to the output; without it the page reads whatever the data folder holds.
     */
    serverLog?: import("./server-log.js").ServerLog;
    /** How the last run ended (see lifecycle.ts); main.ts reads it at start. */
    lastStop?: import("./lifecycle.js").LastStop;
  } = {},
) {
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: options.logger === "error" ? "error" : (process.env.LOG_LEVEL ?? "info"),
            ...(options.serverLog ? { stream: options.serverLog.stream } : {}),
          },
    // Behind a reverse proxy: the browser's address and https come from X-Forwarded-*.
    trustProxy: config.trustProxy,
  });
  const { db, close } = createDb(config.DATABASE_URL);
  const services = await createServices(config, db, options);
  app.decorate("db", db);
  app.decorate("services", services);
  app.decorateRequest("user", null as unknown as UserRow);
  let modelSweep: NodeJS.Timeout | undefined;
  let fileSweep: NodeJS.Timeout | undefined;
  let privateSweep: NodeJS.Timeout | undefined;
  app.addHook("onReady", async () => {
    // ChatGPT already checks at provider boot. Keep both lists current without a browser.
    void discoverCodex(true).catch(() => {});
    modelSweep = setInterval(() => {
      void services.providers.chatgpt.refreshModels(true).catch(() => {});
      void discoverCodex(true).catch(() => {});
    }, 15 * 60_000);
    modelSweep.unref();
    // Replies cut off by a restart get a note in their chat, so nobody waits for them.
    await services.bridge
      .recover(options.lastStop)
      .catch((err: Error) => app.log.error(err, "recover failed"));
    // Background tasks cut off the same way are marked, with a note in the chat they came from.
    await services.tasks.recover().catch((err: Error) => app.log.error(err, "recover failed"));
    if (options.watches !== false) {
      await services.watches.start();
      // Issue-to-PR jobs poll GitHub where no webhook is set up (tests drive them by hand).
      await services.shipyard.jobs.start();
    }
    await services.backups.start();
    // Files of conversations or people deleted while the server was down (or by a restore), and
    // uploads nobody sent; then hourly, so abandoned uploads don't pile up.
    void services.files.sweep().catch(() => {});
    fileSweep = setInterval(() => void services.files.sweep().catch(() => {}), 3600_000);
    fileSweep.unref();
    await services.bridge.loadGroups();
    // Private chats left alone for an hour are deleted, also ones a restart cut off.
    const sweepPrivate = () => void services.bridge.sweepPrivateChats().catch(() => {});
    sweepPrivate();
    privateSweep = setInterval(sweepPrivate, 5 * 60_000);
    privateSweep.unref();
    // Chat bridges connect in the background when configured; problems show on their pages.
    void services.telegram.start();
    void services.slack.start();
  });
  // Crew on the Claude Code CLI reach Shipmate's tools over loopback (see cli-mcp.ts).
  app.addHook("onListen", async () => {
    const address = app.server.address();
    if (address && typeof address === "object") {
      services.bridge.cliTools.setBaseUrl(
        `http://${loopbackHost(address.address)}:${address.port}`,
      );
    }
  });
  app.addHook("onClose", async () => {
    clearInterval(modelSweep);
    clearInterval(fileSweep);
    clearInterval(privateSweep);
    await services.backups.stop();
    services.localAi.close();
    await services.watches.stop();
    services.shipyard.jobs.stop();
    services.hosts.close();
    services.approvals.close();
    await services.discord.stop();
    await services.telegram.stop();
    await services.slack.stop();
    await services.bridge.close();
    await mcpPool.close();
    await close();
  });

  // The app's own files and API replies travel compressed: about a quarter of the size on a phone.
  app.addHook("onRequest", async (req) => {
    // A part of a file must arrive as asked for, so ranges are never compressed.
    if (req.headers.range) req.headers["x-no-compression"] = "1";
  });
  await app.register(compress, {
    encodings: ["br", "gzip"],
    brotliOptions: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } },
  });
  await app.register(cookie);
  await app.register(websocket);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
    if (err instanceof ZodError) {
      const issue = err.issues[0];
      const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
      return reply.code(400).send({ error: `${where}${issue?.message ?? "invalid request"}` });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: (err as Error).message });
    req.log.error(err);
    return reply.code(500).send({ error: "something went wrong on the server" });
  });

  app.addHook("onRequest", async (req) => {
    const path = req.url.split("?")[0] ?? "";
    // While a backup is being restored nothing may change; the page waits for the restart.
    if (path.startsWith("/api/") && req.method !== "GET" && services.backups.restoring) {
      throw new HttpError(503, "Shipmate is restoring a backup. It will be back in a moment.");
    }
    if (!path.startsWith("/api/") || PUBLIC.has(path)) return;
    if (PUBLIC_PREFIXES.some((p) => path.startsWith(p))) return;
    const user = await services.sessions.user(req);
    if (!user) throw new HttpError(401, "sign in first");
    req.user = user;
  });

  app.get("/healthz", async () => {
    await db.execute(sql`select 1`);
    return { ok: true, version: SHIPMATE_VERSION };
  });

  app.get("/api/meta", async () => ({
    version: SHIPMATE_VERSION,
    url: config.SHIPMATE_URL,
    coreMcpServers: coreServers().map((s) => s.id),
  }));

  await authRoutes(app, services);
  await userRoutes(app, services);
  await providerRoutes(app, services);
  await crewRoutes(app, services);
  await hostRoutes(app, services);
  await app.register(async (scope) => serverFileRoutes(scope, services, config));
  await conversationRoutes(app, services);
  await limitRoutes(app, services);
  await openrouterRoutes(app, services);
  await usageRoutes(app, services);
  await settingsRoutes(app, services);
  await onboardingRoutes(app, services);
  await skillRoutes(app, services);
  await approvalRoutes(app, services);
  await watchRoutes(app, services);
  await taskRoutes(app, services);
  await listRoutes(app, services);
  await mcpRoutes(app, services);
  await profileRoutes(app, services);
  await shipyardRoutes(app, services);
  await discordRoutes(app, services);
  await telegramRoutes(app, services);
  await slackRoutes(app, services);
  await backupRoutes(app, services);
  await claudeCliRoutes(app, services);
  await codexCliRoutes(app, services);
  await cursorCliRoutes(app, services);
  await geminiCliRoutes(app, services);
  await cliLoginRoutes(app, services);
  await terminalRoutes(app, services, { publicUrl: config.SHIPMATE_URL });
  await cliMcpRoutes(app, services.bridge.cliTools);
  await pushRoutes(app, services);
  await fileRoutes(app, services);
  await documentRoutes(app, services);
  await webRoutes(app, services);
  await promptRoutes(app, services);
  await hostedAppRoutes(app, services);
  await apiKeyRoutes(app, services);
  await voiceRoutes(app, services);
  await petRoutes(app, services);
  await localAiRoutes(app, services);
  await healthRoutes(app, services);
  await oidcRoutes(app, services);
  await themeRoutes(app, services);
  await logRoutes(app, options.serverLog ?? new ServerLog(config.dirs.root));

  // The Bridge's live channel: streams crew replies and takes messages from the person.
  app.get("/api/ws", { websocket: true }, (socket, req) => {
    const user = req.user;
    const send = (event: ServerEvent) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
    };
    const disconnect = services.bridge.connect(user.id, send);
    // While a tab is open, crew replies show there instead of as push notifications.
    const present = services.push.opened(user.id);
    // Reverse proxies close quiet connections (nginx after 60 s by default); a ping every
    // 25 s keeps the Bridge's socket open while nobody is talking.
    const keepalive = setInterval(() => {
      if (socket.readyState === socket.OPEN) socket.ping();
    }, WS_PING_MS);
    // Closing the page only stops the updates: turns keep running and are saved, and the page
    // catches up with a `watch` when it comes back.
    socket.on("close", () => {
      clearInterval(keepalive);
      disconnect();
      present();
    });
    send({ type: "hello", version: SHIPMATE_VERSION, userId: user.id });
    socket.on("message", (raw: Buffer) => {
      let event: ClientEvent;
      try {
        event = ClientEventSchema.parse(JSON.parse(raw.toString()));
      } catch {
        send({ type: "error", message: "unrecognized message" });
        return;
      }
      if (services.backups.restoring) {
        send({ type: "error", message: "Shipmate is restoring a backup. Try again in a moment." });
        return;
      }
      void handle(event).catch((err: Error) =>
        send({
          type: "error",
          ...("conversationId" in event ? { conversationId: event.conversationId } : {}),
          message: err.message,
        }),
      );
    });

    // Reload the account for every message, so a changed role or cap (or a signed-out
    // session) applies to sockets that are already open.
    const handle = async (event: ClientEvent) => {
      const current = await services.sessions.user(req);
      if (!current || current.id !== user.id) {
        send({ type: "error", message: "sign in again" });
        socket.close();
        return;
      }
      if (event.type === "approve") {
        services.approvals.decide(current.id, event.approvalId, event.decision, event.answer);
      } else if (event.type === "send") {
        await services.bridge.send(
          current,
          event.conversationId,
          event.text,
          event.attachments ?? [],
        );
      } else if (event.type === "warm") {
        // Only a head start: whatever stops it is reported by the message itself.
        await services.bridge.warm(current, event.conversationId).catch(() => {});
      } else if (event.type === "watch") {
        send(await services.bridge.live(current, event.conversationId));
      } else {
        await services.bridge.abort(current, event.conversationId);
      }
    };
  });

  if (config.WEB_DIST && existsSync(config.WEB_DIST)) {
    const index = await readFile(join(config.WEB_DIST, "index.html"), "utf8");
    const shell = async (reply: FastifyReply) =>
      reply
        .header("Cache-Control", "no-cache")
        .type("text/html; charset=utf-8")
        .send(siteShell(index, await services.settings.getJson<string>("siteIcon")));
    app.get("/", (_req, reply) => shell(reply));
    app.get("/index.html", (_req, reply) => shell(reply));
    await app.register(fastifyStatic, {
      globIgnore: ["index.html"],
      root: config.WEB_DIST,
      wildcard: false,
      // PWA: the service worker and the shell must revalidate every load; hashed assets never change.
      cacheControl: false,
      setHeaders(res, filePath) {
        const name = filePath.replaceAll("\\", "/");
        if (name.endsWith("/sw.js") || name.endsWith("/index.html")) {
          res.setHeader("Cache-Control", "no-cache");
        } else if (name.includes("/assets/")) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          res.setHeader("Cache-Control", "public, max-age=0");
        }
        if (name.endsWith(".webmanifest")) {
          res.setHeader("Content-Type", "application/manifest+json");
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      // A page file from before an update is gone. Answering with the shell would let the
      // service worker keep that HTML as if it were the script.
      const known = !req.url.startsWith("/api") && !req.url.startsWith("/assets/");
      if (req.method === "GET" && known) return shell(reply);
      return reply.code(404).send({ error: "not found" });
    });
  }

  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    db: import("@shipmate/db").Db;
    services: import("./services.js").Services;
  }
  interface FastifyRequest {
    /** Set for every /api route except the public ones. */
    user: UserRow;
  }
}

/** The address a process in this container uses to reach the server's own port. */
export function loopbackHost(address: string): string {
  if (address === "0.0.0.0" || address === "::" || address === "" || address === "::1") {
    return address === "::1" ? "[::1]" : "127.0.0.1";
  }
  return address.includes(":") ? `[${address}]` : address;
}

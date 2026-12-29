import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { conversations, runMigrations } from "@shipmate/db";
import { desc, eq, sql as q } from "drizzle-orm";
import postgres from "postgres";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import type { DiscordClientPort } from "./discord/port.js";
import type { PushFetch } from "./push/webpush.js";
import type { WeatherService } from "./services/weather.js";
import type { WebDeps } from "./services/web.js";
import type { SlackPort } from "./slack/port.js";
import type { TelegramPort } from "./telegram/port.js";
import type { VoiceFetch } from "./voice/service.js";

/**
 * Database for integration tests; they are skipped when it is unset. The tests wipe it, so it is
 * deliberately separate from DATABASE_URL.
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/** A real PDF with one physical page per string. Test input is plain ASCII. */
export function tinyPdf(...pages: string[]): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const text of pages) {
    const stream = `BT /F1 6 Tf 20 100 Td (${text}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 12000 144] /Contents ${objects.length + 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  }
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** Wipe the database and apply migrations from scratch. */
export async function resetDatabase(url: string) {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(
      "drop schema if exists drizzle cascade; drop schema public cascade; create schema public;",
    );
  } finally {
    await sql.end();
  }
  await runMigrations(url);
}

/** A full app on a fresh database and data dir, with a scripted "faux/m" model. */
export async function testApp(
  url: string,
  options: {
    watches?: boolean;
    /** Pace scripted model output for tests of a live stream. */
    tokensPerSecond?: number;
    discordPort?: DiscordClientPort;
    telegramPort?: TelegramPort;
    slackPort?: SlackPort;
    weather?: WeatherService;
    web?: WebDeps;
    pushFetch?: PushFetch;
    voiceFetch?: VoiceFetch;
    googleFetch?: typeof fetch;
    openrouterFetch?: typeof fetch;
    petFetch?: typeof fetch;
    codexPainter?: import("./pets/codex.js").CodexPainter;
    /** Called where a real server would restart itself (after a restore). */
    restart?: () => void;
    /** Extra config variables (e.g. SHIPMATE_UPDATE_CHECK). */
    env?: Record<string, string>;
  } = {},
) {
  await resetDatabase(url);
  const dataDir = mkdtempSync(join(tmpdir(), "shipmate-test-"));
  const config = loadConfig({
    DATABASE_URL: url,
    SHIPMATE_DATA_DIR: dataDir,
    SHIPMATE_MCP: "off",
    // Never ask the real GitHub for releases from tests.
    SHIPMATE_UPDATE_CHECK: "off",
    ...options.env,
  });
  const modelRuntime = await ModelRuntime.create({
    authPath: join(dataDir, "auth.json"),
    modelsPath: join(dataDir, "models.json"),
    allowModelNetwork: false,
  });
  // "m" and "eyes" see images; "text-only" does not (photos in chat route to a vision model).
  const faux = fauxProvider({
    provider: "faux",
    ...(options.tokensPerSecond ? { tokensPerSecond: options.tokensPerSecond } : {}),
    models: [{ id: "m" }, { id: "text-only", input: ["text"] }, { id: "eyes" }],
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const app = await buildApp(config, {
    modelRuntime,
    extraProviders: ["faux"],
    logger: "error",
    watches: options.watches ?? false,
    ...(options.discordPort ? { discordPort: options.discordPort } : {}),
    ...(options.telegramPort ? { telegramPort: options.telegramPort } : {}),
    ...(options.slackPort ? { slackPort: options.slackPort } : {}),
    ...(options.weather ? { weather: options.weather } : {}),
    ...(options.web ? { web: options.web } : {}),
    ...(options.pushFetch ? { pushFetch: options.pushFetch } : {}),
    ...(options.voiceFetch ? { voiceFetch: options.voiceFetch } : {}),
    ...(options.googleFetch ? { googleFetch: options.googleFetch } : {}),
    ...(options.petFetch ? { petFetch: options.petFetch } : {}),
    ...(options.openrouterFetch ? { openrouterFetch: options.openrouterFetch } : {}),
    ...(options.codexPainter ? { codexPainter: options.codexPainter } : {}),
    // Never the real one: it ends the process.
    restart: options.restart ?? (() => {}),
  });
  await app.ready();
  return { app, faux, config };
}

/** What one scripted model call sees. */
export interface FauxCall {
  /** The crew member answering, by the name in its instructions. */
  who: string;
  /** The newest message: the person's words, a Shipmate note, or a tool's result. */
  last: string;
  /** Everything in the request, for looser checks. */
  all: string;
}

/**
 * Background tasks run beside the Captain, so scripted replies in a fixed order no longer hold:
 * answer by who is asking and what they were last told instead.
 */
export function answerBy(
  faux: Awaited<ReturnType<typeof testApp>>["faux"],
  brain: (call: FauxCall) => AssistantMessage | Promise<AssistantMessage>,
  calls = 40,
) {
  faux.setResponses(
    Array.from({ length: calls }, () => (context: { messages: unknown[] }) => {
      const all = JSON.stringify(context);
      const who = /You are (\w+), a crew member of a self-hosted/.exec(all)?.[1] ?? "?";
      return brain({ who, last: JSON.stringify(context.messages.at(-1) ?? ""), all });
    }),
  );
}

/**
 * Waits until the background tasks handed over in a chat are over: none is open, each result is
 * in the chat, and its Captain has had its say about the last one.
 */
export async function tasksSettled(
  app: Awaited<ReturnType<typeof testApp>>["app"],
  conversationId: string,
  ms = 10_000,
) {
  const quiet = async () => {
    const [row] = (await app.db.execute(q`
      select
        (select count(*)::int from tasks
          where parent_conversation_id = ${conversationId}
            and status in ('queued', 'running', 'waiting')) as open,
        (select count(*)::int from tasks t
          where t.parent_conversation_id = ${conversationId}
            and t.status in ('done', 'failed')
            and not exists (
              select 1 from messages m
              where m.conversation_id = ${conversationId}
                and coalesce(m.meta->'task'->>'id', m.meta->'taskEnded'->>'id') = t.id::text
            )) as unreported,
        (select turn_started_at from conversations where id = ${conversationId}) as turn,
        (select meta from messages where conversation_id = ${conversationId}
          order by created_at desc limit 1) as last
    `)) as unknown as Array<{
      open: number;
      unreported: number;
      turn: unknown;
      last: Record<string, unknown> | null;
    }>;
    if (!row || row.open > 0 || row.unreported > 0 || row.turn) return false;
    // A result that is the newest message still waits for the Captain's word on it.
    return !row.last?.task && !row.last?.taskEnded;
  };
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await quiet()) {
      // The Captain's turn about the next result starts a moment after the last one ends.
      await new Promise((r) => setTimeout(r, 150));
      if (await quiet()) return;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("background tasks did not settle");
}

/** A 1×1 PNG. */
export const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * A crew reply with a stored picture, in the newest conversation on `surface`, as the Bridge
 * sends it. It also lists a PDF (not a picture) and a picture whose file is gone; the relays
 * skip both.
 */
export async function emitCrewPicture(
  app: Awaited<ReturnType<typeof testApp>>["app"],
  surface: string,
  content: string,
) {
  const [conv] = await app.db
    .select()
    .from(conversations)
    .where(eq(conversations.surface, surface))
    .orderBy(desc(conversations.createdAt))
    .limit(1);
  if (!conv) throw new Error(`no ${surface} conversation`);
  const picture = await app.services.files.upload(conv.userId, conv.id, {
    name: "chart.png",
    type: "image/png",
    data: TINY_PNG,
  });
  const gone = { ...picture, id: randomUUID(), name: "gone.png" };
  const pdf = { ...picture, id: randomUUID(), name: "notes.pdf", kind: "pdf" as const };
  app.services.bridge.emit(conv.userId, {
    type: "message",
    conversationId: conv.id,
    message: {
      id: randomUUID(),
      conversationId: conv.id,
      role: "assistant",
      content,
      author: { kind: "crew", slug: "captain", name: "Captain" },
      meta: { attachments: [picture, pdf, gone] },
      createdAt: new Date().toISOString(),
    },
  });
  return picture;
}

import type { PublishedAppRef } from "@shipmate/core";
import { type Db, publishedApps } from "@shipmate/db";
import { and, eq, inArray, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { HttpError } from "../auth.js";
import { chatIdOpenTo } from "../chat-access.js";
import { SettingsService } from "./settings.js";

type Row = typeof publishedApps.$inferSelect;

/** Largest app by default, and the most an owner may allow, in MB. */
export const DEFAULT_APP_SIZE_MB = 50;
export const MAX_APP_SIZE_MB = 200;
const SIZE_KEY = "appSizeMb";

/** Published apps whose reply was never saved (the turn failed) go after this long. */
const UNSENT_TTL_MS = 24 * 3600_000;

/**
 * Apps agents built as files and published to a chat (`publish_app`, bundled by app-bundle.ts).
 * Each shows on the reply it came with; people in that chat can load it.
 */
export class PublishedAppService {
  readonly #settings: SettingsService;

  constructor(private readonly db: Db) {
    this.#settings = new SettingsService(db);
  }

  /** The largest app the owner allows, in MB. */
  async sizeLimitMb(): Promise<number> {
    const value = await this.#settings.getJson<unknown>(SIZE_KEY);
    return typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= MAX_APP_SIZE_MB
      ? value
      : DEFAULT_APP_SIZE_MB;
  }

  async setSizeLimitMb(mb: number): Promise<void> {
    await this.#settings.setJson(SIZE_KEY, mb);
  }

  async add(input: {
    conversationId: string;
    userId: string;
    crewSlug: string;
    title: string;
    html: string;
    files: number;
  }): Promise<PublishedAppRef> {
    await this.db
      .delete(publishedApps)
      .where(
        and(
          isNull(publishedApps.messageId),
          lt(publishedApps.createdAt, new Date(Date.now() - UNSENT_TTL_MS)),
        ),
      );
    const [row] = await this.db.insert(publishedApps).values(input).returning();
    if (!row) throw new Error("insert failed");
    return toRef(row);
  }

  /** Tie apps to the reply they show on. */
  async attach(ids: string[], messageId: string): Promise<void> {
    if (!ids.length) return;
    await this.db
      .update(publishedApps)
      .set({ messageId })
      .where(and(inArray(publishedApps.id, ids), isNull(publishedApps.messageId)));
  }

  /** One app's page, for someone in its chat. */
  async read(userId: string, id: string): Promise<{ app: PublishedAppRef; html: string }> {
    if (!z.string().uuid().safeParse(id).success) throw new HttpError(404, "app not found");
    const [row] = await this.db
      .select()
      .from(publishedApps)
      .where(and(eq(publishedApps.id, id), chatIdOpenTo(publishedApps.conversationId, userId)))
      .limit(1);
    if (!row) throw new HttpError(404, "app not found");
    return { app: toRef(row), html: row.html };
  }
}

function toRef(row: Row): PublishedAppRef {
  return { id: row.id, title: row.title, size: row.html.length, files: row.files };
}

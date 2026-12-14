import { randomBytes } from "node:crypto";
import type { HostAppRequest, HostedAppAccess, HostedAppDto } from "@shipmate/core";
import { type Db, hostedApps, messages, users } from "@shipmate/db";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { atLeast, HttpError, type UserRow } from "../auth.js";
import type { Bridge } from "../bridge.js";
import { appIcon, inlineIcon, normalizeIcon } from "./icons.js";
import { MAX_APP_SIZE_MB } from "./published-apps.js";

type Row = typeof hostedApps.$inferSelect;

/** Most apps one person can host. */
const MAX_APPS = 100;
/** Room for what the web app adds around an app's own page (React and Tailwind: about 0.5 MB). */
const PAGE_EXTRA = 5_000_000;
/** Largest page any owner setting allows, for the route's body limit. */
export const MAX_APP_HTML = MAX_APP_SIZE_MB * 1_000_000 + PAGE_EXTRA;

/** "Tip calculator!" → "tip-calculator", for the start of an app's address. */
function slugBase(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32)
      .replace(/-+$/, "") || "app"
  );
}

/** A short random tail, so an address cannot be guessed from the app's name. */
function slugTail(): string {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  return [...randomBytes(10)].map((b) => abc[b % abc.length]).join("");
}

/**
 * Apps from chats, hosted at their own address on this Shipmate. A link keeps the version it was
 * made from until its owner moves it to another; anyone with it, or only people signed in here,
 * can open it.
 */
export class HostedAppService {
  constructor(
    private readonly db: Db,
    private readonly bridge: Bridge,
  ) {}

  async list(user: UserRow, conversationId?: string): Promise<HostedAppDto[]> {
    const everyone = atLeast(user.role, "admin");
    const rows = await this.db
      .select({ app: hostedApps, ownerName: users.displayName })
      .from(hostedApps)
      .innerJoin(users, eq(users.id, hostedApps.ownerId))
      .where(
        and(
          everyone ? undefined : eq(hostedApps.ownerId, user.id),
          conversationId ? eq(hostedApps.conversationId, conversationId) : undefined,
        ),
      )
      .orderBy(desc(hostedApps.updatedAt));
    return rows.map((r) => toDto(r.app, r.ownerName, user));
  }

  /** Make the link for a chat's app, or move an existing one to the given version. */
  async host(user: UserRow, input: HostAppRequest): Promise<HostedAppDto> {
    const conv = await this.bridge.openConversation(user, input.conversationId);
    if (conv.privateChat) throw new HttpError(400, "Apps from a private chat cannot be shared.");
    const mb = await this.bridge.publishedApps.sizeLimitMb();
    if (input.html.length > mb * 1_000_000 + PAGE_EXTRA) {
      throw new HttpError(413, `This app is over the ${mb} MB limit for apps.`);
    }
    const [msg] = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.id, input.messageId), eq(messages.conversationId, conv.id)))
      .limit(1);
    if (!msg) throw new HttpError(404, "message not found");
    const [existing] = await this.db
      .select()
      .from(hostedApps)
      .where(
        and(
          eq(hostedApps.ownerId, user.id),
          eq(hostedApps.conversationId, conv.id),
          eq(hostedApps.appKey, input.appKey),
        ),
      )
      .limit(1);
    let generatedIcon: string | undefined;
    if (input.icon) generatedIcon = await normalizeIcon(input.icon);
    else {
      const embedded = inlineIcon(input.html);
      // A malformed optional mark in a code block must not prevent sharing the app.
      if (embedded) generatedIcon = await normalizeIcon(embedded).catch(() => undefined);
    }
    if (existing) {
      const [row] = await this.db
        .update(hostedApps)
        .set({
          ...(generatedIcon ? { generatedIcon } : {}),
          title: input.title,
          html: input.html,
          messageId: msg.id,
          ...(input.access ? { access: input.access } : {}),
          updatedAt: new Date(),
        })
        .where(eq(hostedApps.id, existing.id))
        .returning();
      return toDto(row ?? existing, user.displayName, user);
    }
    const mine = await this.db
      .select({ id: hostedApps.id })
      .from(hostedApps)
      .where(eq(hostedApps.ownerId, user.id));
    if (mine.length >= MAX_APPS) {
      throw new HttpError(400, "You share too many apps. Stop sharing some first.");
    }
    const [row] = await this.db
      .insert(hostedApps)
      .values({
        generatedIcon: generatedIcon ?? null,
        slug: `${slugBase(input.title)}-${slugTail()}`,
        ownerId: user.id,
        conversationId: conv.id,
        appKey: input.appKey,
        messageId: msg.id,
        title: input.title,
        html: input.html,
        access: input.access ?? "link",
      })
      .returning();
    if (!row) throw new Error("insert failed");
    return toDto(row, user.displayName, user);
  }

  async update(
    user: UserRow,
    id: string,
    patch: { access?: HostedAppAccess | undefined; icon?: string | null | undefined },
  ): Promise<HostedAppDto> {
    const row = await this.#mine(user, id);
    const [next] = await this.db
      .update(hostedApps)
      .set({
        ...(patch.icon !== undefined
          ? { customIcon: patch.icon === null ? null : await normalizeIcon(patch.icon) }
          : {}),
        ...(patch.access ? { access: patch.access } : {}),
        updatedAt: new Date(),
      })
      .where(eq(hostedApps.id, row.id))
      .returning();
    const [owner] = await this.db
      .select({ name: users.displayName })
      .from(users)
      .where(eq(users.id, row.ownerId));
    return toDto(next ?? row, owner?.name ?? "", user);
  }

  async remove(user: UserRow, id: string): Promise<void> {
    const row = await this.#mine(user, id);
    await this.db.delete(hostedApps).where(eq(hostedApps.id, row.id));
  }

  async artwork(slug: string) {
    if (!/^[a-z0-9-]{1,64}$/.test(slug)) return null;
    const { title, access, generatedIcon, customIcon } = hostedApps;
    const [row] = await this.db
      .select({ slug: hostedApps.slug, title, access, generatedIcon, customIcon })
      .from(hostedApps)
      .where(eq(hostedApps.slug, slug));
    return row ?? null;
  }

  /** The app behind an address, for serving it; null when there is none. */
  async bySlug(slug: string): Promise<Row | null> {
    if (!/^[a-z0-9-]{1,64}$/.test(slug)) return null;
    const [row] = await this.db.select().from(hostedApps).where(eq(hostedApps.slug, slug));
    return row ?? null;
  }

  /** One of the asker's apps, or any app for owners and admins. */
  async #mine(user: UserRow, id: string): Promise<Row> {
    if (!z.string().uuid().safeParse(id).success) throw new HttpError(404, "app not found");
    const [row] = await this.db.select().from(hostedApps).where(eq(hostedApps.id, id));
    if (!row || (row.ownerId !== user.id && !atLeast(user.role, "admin"))) {
      throw new HttpError(404, "app not found");
    }
    return row;
  }
}

function toDto(row: Row, ownerName: string, user: UserRow): HostedAppDto {
  return {
    id: row.id,
    iconRevision: appIcon(row).rev,
    customIcon: Boolean(row.customIcon),
    slug: row.slug,
    title: row.title,
    access: row.access === "members" ? "members" : "link",
    conversationId: row.conversationId,
    appKey: row.appKey,
    messageId: row.messageId,
    ownerName,
    mine: row.ownerId === user.id,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

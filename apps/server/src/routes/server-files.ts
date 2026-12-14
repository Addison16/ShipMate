import { createHash, randomBytes, randomUUID } from "node:crypto";
import { basename } from "node:path";
import { settings, users } from "@shipmate/db";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { HttpError, requireRole } from "../auth.js";
import type { Config } from "../config.js";
import { FileRoot, fingerprint } from "../hosts/file-root.js";
import type { Services } from "../services.js";

const prefix = "/api/servers/:id/files";
type Params = { id: string };
const key = "serverFileShares";
const hours = { "1h": 1, "24h": 24, "7d": 168 };
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const FilePath = z.string().max(2048);
const FileBody = z.object({ path: FilePath.min(1) }).strict();
interface Share {
  id: string;
  host: string;
  name: string;
  owner: string;
  path: string;
  stamp: string;
  digest: string;
  expires: string;
}
const live = (item: Share) => Date.parse(item.expires) > Date.now();
const dto = ({ id, path, expires }: Share) => ({ id, path, expires });
const unavailable = () => new HttpError(404, "No such file or server.");
function download(
  reply: FastifyReply,
  path: string,
  { source, st }: Awaited<ReturnType<FileRoot["download"]>>,
) {
  reply
    .header(
      "content-disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(basename(path.startsWith(":") ? path.slice(1) : path)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
    )
    .header("content-security-policy", "default-src 'none'; sandbox")
    .header("x-content-type-options", "nosniff")
    .header("content-length", st.size.toString())
    .type("application/octet-stream");
  if (st.size === 0n) {
    void source.close();
    return reply.send(Buffer.alloc(0));
  }
  return reply.send(source.createReadStream({ end: Number(st.size) - 1 }));
}

export async function serverFileRoutes(app: FastifyInstance, s: Services, config: Config) {
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("cache-control", "no-store").header("referrer-policy", "no-referrer");
  });
  // Native form POST lets browsers save a large file without buffering it in JS.
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string", bodyLimit: 8192 },
    (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))),
  );
  const shares = async () => ((await s.settings.getJson<Share[]>(key)) ?? []).filter(live);
  const host = (id: string) => {
    const match = s.hosts.list("").find((h) => h.id === id);
    if (!match) throw unavailable();
    return match;
  };
  const edit = (change: (rows: Share[]) => void) =>
    s.db.transaction(async (tx) => {
      await tx.insert(settings).values({ key, value: [] }).onConflictDoNothing();
      const [row] = await tx.select().from(settings).where(eq(settings.key, key)).for("update");
      const paired = s.hosts.list("");
      const rows = ((row?.value ?? []) as Share[]).filter(
        (item) => live(item) && paired.some((h) => h.id === item.host && h.name === item.name),
      );
      change(rows);
      await tx
        .update(settings)
        .set({ value: rows, updatedAt: new Date() })
        .where(eq(settings.key, key));
    });

  app.get<{ Params: Params }>(prefix, async (req) => {
    requireRole(req.user, "owner");
    const h = host(req.params.id);
    const { path } = z
      .object({ path: FilePath.default("") })
      .strict()
      .parse(req.query);
    const listing = await new FileRoot(config, h.name).list(path).catch((error) => {
      if (path) throw error;
      return null;
    });
    const links = (await shares()).filter(
      (x) => x.host === h.id && x.name === h.name && x.owner === req.user.id,
    );
    return {
      enabled: !!listing,
      path,
      ...(listing ?? { entries: [], truncated: false }),
      shares: links.map(dto),
    };
  });
  app.post<{ Params: Params }>(`${prefix}/download`, { bodyLimit: 8192 }, async (req, reply) => {
    requireRole(req.user, "owner");
    const h = host(req.params.id);
    const { path } = FileBody.parse(req.body);
    return download(reply, path, await new FileRoot(config, h.name).download(path));
  });
  app.post<{ Params: Params }>(`${prefix}/shares`, { bodyLimit: 8192 }, async (req) => {
    requireRole(req.user, "owner");
    if (!req.headers["content-type"]?.startsWith("application/json"))
      throw new HttpError(415, "Use JSON to create a link.");
    const h = host(req.params.id);
    const { path, ttl } = FileBody.extend({ ttl: z.enum(["1h", "24h", "7d"]) }).parse(req.body);
    const { source, st } = await new FileRoot(config, h.name).download(path);
    await source.close();
    const token = randomBytes(32).toString("base64url");
    const item: Share = {
      id: randomUUID(),
      host: h.id,
      name: h.name,
      owner: req.user.id,
      path,
      stamp: fingerprint(st),
      digest: hash(token),
      expires: new Date(Date.now() + hours[ttl] * 3600_000).toISOString(),
    };
    await edit((rows) => {
      if (rows.length >= 100)
        throw new HttpError(
          409,
          "Revoke a link before creating another. Limit is 100 active links.",
        );
      rows.push(item);
    });
    await s.audit.record({
      userId: req.user.id,
      crewMemberId: null,
      action: "server.file.share",
      summary: `Created a ${ttl} download link for ${h.name}`,
      decision: null,
      detail: { id: item.id, host: h.id },
    });
    return { ...dto(item), token };
  });
  app.delete<{ Params: Params & { shareId: string } }>(`${prefix}/shares/:shareId`, async (req) => {
    requireRole(req.user, "owner");
    const h = host(req.params.id);
    await edit((rows) => {
      const i = rows.findIndex(
        (x) =>
          x.id === req.params.shareId &&
          x.host === h.id &&
          x.name === h.name &&
          x.owner === req.user.id,
      );
      if (i === -1) throw unavailable();
      rows.splice(i, 1);
    });
    await s.audit.record({
      userId: req.user.id,
      crewMemberId: null,
      action: "server.file.revoke",
      summary: `Revoked a download link for ${h.name}`,
      decision: null,
      detail: { id: req.params.shareId, host: h.id },
    });
    return { ok: true };
  });
  app.post("/api/shared/files/download", { bodyLimit: 1024 }, async (req, reply) => {
    const missing = () =>
      reply
        .code(404)
        .type("text/plain")
        .send("File no longer shared. Ask the owner for a new link.");
    const input = z
      .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
      .strict()
      .safeParse(req.body);
    if (!input.success || !config.SHIPMATE_FILE_ROOT) return missing();
    const digest = hash(input.data.token);
    const item = (await shares()).find((x) => x.digest === digest);
    if (!item) return missing();
    const [owner] = await s.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, item.owner), eq(users.role, "owner")))
      .limit(1);
    if (!owner) return missing();
    const opened = await new FileRoot(config, item.name).download(item.path).catch(() => null);
    if (!opened) return missing();
    if (
      !live(item) ||
      !s.hosts.list("").some((h) => h.id === item.host && h.name === item.name) ||
      item.stamp !== fingerprint(opened.st)
    ) {
      await opened.source.close();
      return missing();
    }
    return download(reply, item.path, opened);
  });
}

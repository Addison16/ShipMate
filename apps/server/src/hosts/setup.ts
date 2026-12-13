import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type HostSetup, type SetupTicket, setupProblem } from "@shipmate/core";
import { authSessions, users } from "@shipmate/db";
import { and, eq, gt } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError, requireRole } from "../auth.js";
import type { Services } from "../services.js";
import { Platform } from "./policy.js";

export const HOST_INSTALLER = "/api/host-connector/setup.sh";
export const HOST_SETUP = "/api/host-connector/setup";
const lifetime = 10 * 60_000;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const Plan = z
  .object({
    name: z.string(),
    platform: Platform,
    targets: z.array(z.string()).max(80),
    changes: z.boolean(),
    url: z.string(),
    apiUrl: z.string().optional(),
  })
  .strict();

function installer() {
  const dir =
    process.env.SHIPMATE_CONNECTORS_DIR ??
    fileURLToPath(new URL("../../../../deploy/hosts/", import.meta.url));
  const read = (name: string) => readFileSync(join(dir, name), "utf8");
  // The public download is identical for every owner. Use the files from this
  // installation, never a moving upstream branch or a host-provided path.
  const source = read("setup.sh")
    .replace("# INSERT HOST SCRIPT", () => read("shipmate-host.sh").trimEnd())
    .replace("# INSERT API SCRIPT", () => read("unraid-api.sh").trimEnd());
  return { source, sha: digest(source) };
}

interface Pending {
  options: HostSetup;
  user: string;
  session: string;
  hash: string;
  expires: number;
}

export function setupRoutes(app: FastifyInstance, s: Services) {
  let bundle: ReturnType<typeof installer> | undefined;
  const pending = new Map<string, Pending>();
  function prune() {
    for (const [id, ticket] of pending) if (ticket.expires <= Date.now()) pending.delete(id);
  }
  app.get(HOST_INSTALLER, (_req, reply) => {
    bundle ??= installer();
    return reply
      .type("text/plain; charset=utf-8")
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "no-store")
      .send(bundle.source);
  });
  app.post("/api/hosts/setup", { bodyLimit: 12_000 }, (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    const session = s.sessions.currentId(req);
    if (!session) throw new HttpError(401, "Sign in again to connect a server.");
    const options = Plan.parse(req.body);
    const error = setupProblem(options);
    if (error) throw new HttpError(400, error);
    if (s.hosts.list("").some((h) => h.name === options.name))
      throw new HttpError(
        409,
        "That server is already paired. Choose a different name or review the existing connection.",
      );
    prune();
    if (pending.size >= 32)
      throw new HttpError(429, "Too many pending setups. Close another setup or wait ten minutes.");
    bundle ??= installer();
    const id = randomUUID();
    const code = randomBytes(16).toString("hex");
    pending.set(id, {
      options,
      user: req.user.id,
      session,
      hash: digest(code),
      expires: Date.now() + lifetime,
    });
    // No secret in history, process arguments or URLs. Pin the exact download
    // before running anything, even when the host reaches us through a proxy.
    const command = `(umask 077; f=$(mktemp) || exit; trap 'rm -f -- "$f"' EXIT; curl -qfsS --noproxy '*' --max-time 30 '${options.url}${HOST_INSTALLER}' -o "$f" && printf '%s  %s\\n' '${bundle.sha}' "$f" | sha256sum -c - && bash "$f" '${options.url}' '${id}')`;
    return { id, code, command, lifetime } satisfies SetupTicket;
  });
  app.get<{ Params: { id: string } }>("/api/hosts/setup/:id", (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    prune();
    const { id } = req.params;
    return { pending: pending.has(id), host: s.hosts.list("").find((h) => h.id === id) ?? null };
  });
  app.delete<{ Params: { id: string } }>("/api/hosts/setup/:id", (req) => {
    requireRole(req.user, "owner");
    // Closing a wizard can revoke an unused code, never a paired host.
    pending.delete(req.params.id);
    return { ok: true };
  });

  async function authorized(auth: string | undefined) {
    const [, id, code] = /^Bearer ([a-f0-9-]{36})\.([a-f0-9]{32})$/.exec(auth ?? "") ?? [];
    const ticket = id && pending.get(id);
    if (id && code && ticket && ticket.hash === digest(code) && ticket.expires > Date.now()) {
      const [owner] = await s.db
        .select({ id: users.id })
        .from(authSessions)
        .innerJoin(users, eq(users.id, authSessions.userId))
        .where(
          and(
            eq(authSessions.id, ticket.session),
            eq(users.id, ticket.user),
            eq(users.role, "owner"),
            gt(authSessions.expiresAt, new Date()),
          ),
        );
      // Recheck after the last await, including racing revocation or redemption.
      if (owner && pending.get(id) === ticket && ticket.expires > Date.now()) return { id, ticket };
    }
    throw new HttpError(401, "Invalid or expired setup code.");
  }
  app.get(HOST_SETUP, async (req, reply) => {
    reply.header("cache-control", "no-store");
    return (await authorized(req.headers.authorization)).ticket.options;
  });
  app.post(HOST_SETUP, { bodyLimit: 128 }, async (req, reply) => {
    reply.header("cache-control", "no-store");
    const { id, ticket } = await authorized(req.headers.authorization);
    if (!pending.delete(id)) throw new HttpError(401, "Setup code already used.");
    const { name, platform } = ticket.options;
    const pair = await s.hosts.pair(name, platform, id);
    await s.audit.record({
      userId: ticket.user,
      crewMemberId: null,
      action: "server.pair",
      summary: `Connected ${name} (${platform}) through setup with all agents off`,
      decision: null,
      detail: { id },
    });
    return pair;
  });
}

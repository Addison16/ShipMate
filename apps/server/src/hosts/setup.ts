import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type HostSetup, type SetupTicket, setupProblem, validSetupTarget } from "@shipmate/core";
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
    discover: z.boolean().optional(),
    logViewer: z.boolean().optional(),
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
  const host = read("shipmate-host.sh");
  const source = read("setup.sh")
    .replace("# INSERT HOST SCRIPT", () => host.trimEnd())
    .replace("# INSERT API SCRIPT", () => read("unraid-api.sh").trimEnd());
  return { source, sha: digest(source), host, hostSha: digest(host) };
}

const Inventory = z
  .object({
    containers: z.array(z.string().max(63)).max(1000),
    labels: z
      .record(
        z.string().regex(/^(ct|vm):[1-9]\d{2,8}$/),
        z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/),
      )
      .optional(),
  })
  .strict();

interface Pending {
  containers?: string[];
  labels?: Record<string, string>;
  selected?: string[];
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
  // Discard abandoned name lists even if no other owner opens setup.
  const cleanup = setInterval(prune, 30_000).unref();
  app.addHook("onClose", async () => {
    clearInterval(cleanup);
    pending.clear();
  });
  app.get<{ Querystring: { file?: string } }>(HOST_INSTALLER, (req, reply) => {
    bundle ??= installer();
    return reply
      .type("text/plain; charset=utf-8")
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "no-store")
      .send(req.query.file === "host" ? bundle.host : bundle.source);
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
    const ticket = pending.get(id);
    const sameSession = ticket?.session === s.sessions.currentId(req);
    return {
      pending: !!ticket,
      host: s.hosts.list("").find((h) => h.id === id) ?? null,
      ...(sameSession && ticket?.containers ? { containers: ticket.containers } : {}),
      ...(sameSession && ticket?.labels ? { labels: ticket.labels } : {}),
      ...(sameSession && ticket?.selected ? { selected: ticket.selected } : {}),
    };
  });
  app.put<{ Params: { id: string } }>(
    "/api/hosts/setup/:id/targets",
    { bodyLimit: 12_000 },
    (req, reply) => {
      requireRole(req.user, "owner");
      reply.header("cache-control", "no-store");
      prune();
      const ticket = pending.get(req.params.id);
      if (!ticket || ticket.session !== s.sessions.currentId(req) || ticket.user !== req.user.id)
        throw new HttpError(403, "Reopen setup in the original owner session.");
      if (!ticket.options.discover || !ticket.containers)
        throw new HttpError(409, "No list is waiting for selection.");
      const { targets } = z
        .object({ targets: z.array(z.string()).max(80) })
        .strict()
        .parse(req.body);
      const options = { ...ticket.options, discover: false, targets };
      // Read-only discovery can finish with no selection. Never enable logs in that case.
      if (!targets.length) delete options.logViewer;
      const error = setupProblem(options);
      if (error) throw new HttpError(400, error);
      const available = new Set(ticket.containers);
      if (targets.some((name) => !available.has(name)))
        throw new HttpError(400, "Choose names reported by this connector.");
      ticket.options = options;
      ticket.selected = targets;
      delete ticket.containers;
      delete ticket.labels;
      return { ok: true };
    },
  );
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
  app.post(HOST_SETUP, { bodyLimit: 110_000 }, async (req, reply) => {
    reply.header("cache-control", "no-store");
    const { id, ticket } = await authorized(req.headers.authorization);
    // Only the installer holding this code can supply the short-lived list.
    // A separate signed-in owner request chooses the final allowlist.
    if (req.body != null) {
      if (pending.get(id) !== ticket || !ticket.options.discover || ticket.containers)
        throw new HttpError(409, "Workload discovery is not pending.");
      const { containers, labels } = Inventory.parse(req.body);
      const names = new Set(containers);
      const { platform } = ticket.options;
      if (containers.some((name) => !validSetupTarget(platform, name)))
        throw new HttpError(400, "Check the workload names for this platform.");
      if (labels) {
        if (platform !== "proxmox" || Object.keys(labels).some((id) => !names.has(id)))
          throw new HttpError(400, "Guest labels must match the reported Proxmox IDs.");
        ticket.labels = labels;
      }
      ticket.containers = [...names].sort();
      return { ok: true };
    }
    if (ticket.options.discover)
      throw new HttpError(409, "Confirm the workload list in Shipmate first.");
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
  return () => {
    bundle ??= installer();
    return bundle.hostSha;
  };
}

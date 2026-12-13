import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../auth.js";
import { HostName, Platform } from "../hosts/policy.js";
import type { Services } from "../services.js";

export const HOST_POLL = "/api/host-connector/poll";
export async function hostRoutes(app: FastifyInstance, s: Services) {
  app.post(HOST_POLL, { bodyLimit: 100_000 }, (req, reply) => {
    reply.header("cache-control", "no-store");
    return s.hosts.poll(req.headers.authorization, req.body);
  });
  app.get<{ Params: { slug: string } }>("/api/crew/:slug/hosts", async (req) => {
    requireRole(req.user, "owner");
    return { hosts: s.hosts.list((await s.crew.row(req.params.slug)).id) };
  });
  app.post("/api/hosts", async (req, reply) => {
    requireRole(req.user, "owner");
    const { name, platform } = z
      .object({ name: HostName, platform: Platform })
      .strict()
      .parse(req.body);
    reply.header("cache-control", "no-store");
    const pair = await s.hosts.pair(name, platform);
    await s.audit.record({
      userId: req.user.id,
      crewMemberId: null,
      action: "server.pair",
      summary: `Added ${name} (${platform}) with all agents off`,
      decision: null,
      detail: { id: pair.id },
    });
    return pair;
  });
  app.put<{ Params: { slug: string; id: string } }>("/api/crew/:slug/hosts/:id", async (req) => {
    requireRole(req.user, "owner");
    const { access } = z
      .object({ access: z.enum(["off", "inspect", "manage"]) })
      .strict()
      .parse(req.body);
    const crew = await s.crew.row(req.params.slug);
    await s.hosts.grant(req.params.id, crew.id, access);
    await s.audit.record({
      userId: req.user.id,
      crewMemberId: crew.id,
      action: "server.access",
      summary: `Changed server access for ${crew.slug} to ${access}`,
      decision: null,
      detail: { id: req.params.id, access },
    });
    return { hosts: s.hosts.list(crew.id) };
  });
  app.delete<{ Params: { id: string } }>("/api/hosts/:id", async (req) => {
    requireRole(req.user, "owner");
    await s.hosts.remove(req.params.id);
    await s.audit.record({
      userId: req.user.id,
      crewMemberId: null,
      action: "server.remove",
      summary: "Disconnected server for all agents",
      decision: null,
      detail: { id: req.params.id },
    });
    return { ok: true };
  });
}

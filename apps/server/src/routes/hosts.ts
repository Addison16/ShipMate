import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError, requireRole } from "../auth.js";
import { HostName, Maintenance, Platform, Target } from "../hosts/policy.js";
import { setupRoutes } from "../hosts/setup.js";
import { listSoftware } from "../hosts/software.js";
import type { Services } from "../services.js";

export const HOST_POLL = "/api/host-connector/poll";
export async function hostRoutes(app: FastifyInstance, s: Services) {
  setupRoutes(app, s);
  app.get("/api/servers", async (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    return { hosts: await s.hosts.dashboard() };
  });
  app.put<{ Params: { id: string } }>("/api/servers/:id/settings", async (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    const settings = z
      .object({ protectedTargets: z.array(Target).max(80), notes: z.string().trim().max(2000) })
      .strict()
      .parse(req.body);
    await s.hosts.configure(req.params.id, settings);
    await s.audit.record({
      userId: req.user.id,
      crewMemberId: null,
      action: "server.settings",
      summary: "Updated protected workloads and owner notes",
      decision: null,
      detail: { id: req.params.id, protectedTargets: settings.protectedTargets },
    });
    return { hosts: await s.hosts.dashboard() };
  });
  app.put<{ Params: { slug: string; id: string } }>(
    "/api/crew/:slug/hosts/:id/maintenance",
    async (req, reply) => {
      requireRole(req.user, "owner");
      reply.header("cache-control", "no-store");
      const policy = Maintenance.parse(req.body);
      const crew = await s.crew.row(req.params.slug);
      if (
        policy.monitor &&
        (crew.status !== "active" ||
          crew.retiredAt ||
          (crew.ownerId && crew.ownerId !== req.user.id))
      )
        throw new HttpError(403, "Select an active shared agent or your own private agent.");
      await s.hosts.maintain(req.params.id, crew.id, req.user.id, policy);
      await s.audit.record({
        userId: req.user.id,
        crewMemberId: crew.id,
        action: "server.policy",
        summary: `Changed monitoring for ${crew.slug} · ${policy.monitor ? "on" : "off"} · ${policy.restartTargets.length} automatic starts permitted`,
        decision: null,
        detail: { id: req.params.id, policy },
      });
      return { hosts: s.hosts.list(crew.id) };
    },
  );
  app.get<{ Params: { id: string } }>("/api/servers/:id/software", async (req) => {
    requireRole(req.user, "owner");
    if (!s.hosts.list("").some((h) => h.id === req.params.id))
      throw new HttpError(404, "No such server");
    return { profiles: listSoftware() };
  });
  app.post<{ Params: { id: string } }>("/api/servers/:id/software", async (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    return { plan: await s.hosts.software(req.params.id, req.body) };
  });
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

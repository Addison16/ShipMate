import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { MonitorPolicySchema } from "@shipmate/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { HttpError, requireRole } from "../auth.js";
import { DiscordSettings } from "../hosts/discord-alerts.js";
import { JournalQuery } from "../hosts/journal.js";
import { HostName, Maintenance, Platform, Target } from "../hosts/policy.js";
import { setupRoutes } from "../hosts/setup.js";
import { listSoftware } from "../hosts/software.js";
import { WorkloadSelection } from "../hosts/ssh.js";
import type { Services } from "../services.js";

export const HOST_METRICS = "/api/host-connector/metrics";
export const HOST_POLL = "/api/host-connector/poll";
export async function hostRoutes(app: FastifyInstance, s: Services) {
  const connectorSha = setupRoutes(app, s);
  app.get("/api/servers", async (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    const hosts = await s.hosts.dashboard();
    return { hosts: hosts.map((h) => ({ ...h, connectorSha: connectorSha() })) };
  });
  app.post(HOST_METRICS, { bodyLimit: 48000 }, (req, reply) => {
    reply.header("cache-control", "no-store");
    return s.hosts.metrics(req.headers.authorization, req.body);
  });
  app.get("/api/servers/companion.py", async (req, reply) => {
    requireRole(req.user, "owner");
    const dir =
      process.env.SHIPMATE_CONNECTORS_DIR ??
      fileURLToPath(new URL("../../../../deploy/hosts/", import.meta.url));
    return reply
      .header("content-disposition", 'attachment; filename="shipmate-monitor.py"')
      .type("text/plain")
      .send(readFileSync(join(dir, "shipmate-monitor.py"), "utf8"));
  });
  app.put<{ Params: { id: string } }>("/api/servers/:id/monitoring", async (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    const { policy, base } = z
      .object({ policy: MonitorPolicySchema, base: MonitorPolicySchema })
      .strict()
      .parse(req.body);
    const { id } = req.params;
    await s.hosts.configureMonitoring(id, policy, base);
    await s.audit.record({
      userId: req.user.id,
      crewMemberId: null,
      action: "server.monitoring",
      summary: "Edited monitoring preferences",
      decision: null,
      detail: { id },
    });
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>("/api/servers/:id/weekly", async (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    s.hosts.journalName(req.params.id);
    return { summary: await s.hosts.weeklySummary(req.params.id) };
  });
  app.get<{ Params: { id: string } }>("/api/servers/:id/investigate", async (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    const { target, code } = z
      .object({ target: Target, code: z.string().regex(/^[a-z_]{1,50}$/) })
      .strict()
      .parse(req.query);
    return s.hosts.investigation(req.params.id, target, code, true);
  });
  const journalPath = "/api/servers/:id/history";
  app.get<{ Params: { id: string } }>(journalPath, async (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    const { id } = req.params;
    s.hosts.journalName(id);
    const query = JournalQuery.parse(req.query);
    const issue = query.issueId ? await s.hosts.journal.issue(id, query.issueId) : undefined;
    const page = await s.hosts.journal.page(id, query);
    return issue ? { ...page, issue } : page;
  });
  app.get<{ Params: { id: string } }>(`${journalPath}/download`, async (req, reply) => {
    requireRole(req.user, "owner");
    const { id } = req.params;
    const name = s.hosts.journalName(id);
    const query = JournalQuery.omit({ before: true }).parse(req.query);
    if (query.issueId) await s.hosts.journal.issue(id, query.issueId);
    reply
      .header("cache-control", "no-store")
      .header(
        "content-disposition",
        `attachment; filename="${name}-history-${query.issueId ?? query.month ?? "all"}.txt"`,
      )
      .type("text/plain; charset=utf-8");
    return reply.send(
      Readable.from(s.hosts.journal.document(id, name, query), { objectMode: false }),
    );
  });
  app.post<{ Params: { id: string } }>(journalPath, { bodyLimit: 16000 }, async (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    const { id } = req.params;
    s.hosts.journalName(id);
    const { summary, target, outcome, issueId } = z
      .object({
        issueId: z.string().uuid().optional(),
        summary: z
          .string()
          .trim()
          .min(1)
          .max(3000)
          .refine((v) => !v.includes("\u0000")),
        target: Target,
        outcome: z.enum(["repaired", "unresolved", "follow-up"]),
      })
      .strict()
      .parse(req.body);
    const entry = await s.hosts.journal.note(id, summary, target, outcome, issueId);
    await s.audit.record({
      userId: req.user.id,
      crewMemberId: null,
      action: "server.repair-note",
      summary: "Added a server repair note",
      decision: null,
      detail: { id, entry: entry.id },
    });
    return entry;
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
    const hosts = await s.hosts.dashboard();
    return { hosts: hosts.map((h) => ({ ...h, connectorSha: connectorSha() })) };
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
  const sshPath = "/api/servers/:id/ssh";
  app.put<{ Params: { id: string } }>(
    `${sshPath}/proxy-manager`,
    { bodyLimit: 4096 },
    async (req, reply) => {
      requireRole(req.user, "owner");
      reply.header("cache-control", "no-store");
      const { id } = req.params;
      await s.hosts.configureProxy(id, dashboardOwner(req), req.body);
      await s.audit.record({
        userId: req.user.id,
        crewMemberId: null,
        action: "server.proxy.session",
        summary:
          req.body === null ? "Disconnected Nginx Proxy Manager" : "Connected Nginx Proxy Manager",
        decision: null,
        detail: { id },
      });
      return {
        hosts: (await s.hosts.dashboard()).map((h) => ({ ...h, connectorSha: connectorSha() })),
      };
    },
  );
  app.put<{ Params: { id: string; slug: string } }>(
    `${sshPath}/agents/:slug`,
    async (req, reply) => {
      requireRole(req.user, "owner");
      reply.header("cache-control", "no-store");
      const { id, slug } = req.params;
      const scopes = z
        .object({ checks: z.boolean(), terminal: z.boolean() })
        .strict()
        .parse(req.body);
      const crew = await s.crew.row(slug);
      if (
        (scopes.checks || scopes.terminal) &&
        (crew.status !== "active" ||
          crew.retiredAt ||
          (crew.ownerId && crew.ownerId !== req.user.id))
      )
        throw new HttpError(403, "Select an active shared agent or your own private agent.");
      await s.hosts.grantHostSsh(id, crew.id, req.user.id, scopes);
      await s.audit.record({
        userId: req.user.id,
        crewMemberId: crew.id,
        action: "server.ssh.grant",
        summary: `SSH access for ${slug} · live checks ${scopes.checks ? "on" : "off"} · terminal ${scopes.terminal ? "on" : "off"}`,
        decision: null,
        detail: { id, ...scopes },
      });
      return {
        hosts: (await s.hosts.dashboard()).map((h) => ({ ...h, connectorSha: connectorSha() })),
      };
    },
  );
  for (const action of ["key", "connect", "forget", "discover"] as const) {
    app.post<{ Params: { id: string } }>(`${sshPath}/${action}`, async (req, reply) => {
      requireRole(req.user, "owner");
      reply.header("cache-control", "no-store");
      const { id } = req.params;
      if (action === "discover") return s.hosts.discoverSsh(id, dashboardOwner(req));
      if (action === "key") await s.hosts.prepareSsh(id);
      else
        await s.hosts.configureSsh(
          id,
          action === "forget" ? null : z.object({}).passthrough().parse(req.body),
        );
      await s.audit.record({
        userId: req.user.id,
        crewMemberId: null,
        action: "server.ssh",
        summary: `SSH · ${action}`,
        decision: null,
        detail: { id },
      });
      return {
        hosts: (await s.hosts.dashboard()).map((h) => ({ ...h, connectorSha: connectorSha() })),
      };
    });
  }
  app.put<{ Params: { id: string } }>(
    `${sshPath}/workloads`,
    { bodyLimit: 8192 },
    async (req, reply) => {
      const owner = dashboardOwner(req);
      const { id } = req.params;
      reply.header("cache-control", "no-store");
      const selection = WorkloadSelection.parse(req.body);
      await s.hosts.saveSshWorkloads(id, owner, selection, async () => {
        const current = await s.sessions.user(req);
        return current?.role === "owner" && current.id === owner.userId && !reply.raw.destroyed;
      });
      await s.audit.record({
        userId: owner.userId,
        crewMemberId: null,
        action: "server.ssh.workloads",
        summary:
          selection.mode === "monitor"
            ? "Saved SSH monitoring selection"
            : "Added workloads to the connector",
        decision: null,
        detail: { id, mode: selection.mode, count: selection.names.length },
      });
      return {
        hosts: (await s.hosts.dashboard()).map((h) => ({ ...h, connectorSha: connectorSha() })),
      };
    },
  );
  const webhookPath = "/api/servers/:id/discord";
  app.route<{ Params: { id: string } }>({
    method: ["PUT", "DELETE"],
    url: webhookPath,
    bodyLimit: 4096,
    async handler(req, reply) {
      requireRole(req.user, "owner");
      reply.header("cache-control", "no-store");
      const config = req.method === "DELETE" ? null : DiscordSettings.parse(req.body);
      await s.hosts.configureDiscord(req.params.id, config);
      await s.audit.record({
        userId: req.user.id,
        crewMemberId: null,
        action: "server.discord",
        summary: config ? "Configured Discord alerts" : "Removed Discord webhook",
        decision: null,
        detail: { id: req.params.id, mode: config?.mode ?? "off" },
      });
      return { ok: true };
    },
  });
  app.post<{ Params: { id: string } }>(`${webhookPath}/test`, async (req, reply) => {
    requireRole(req.user, "owner");
    reply.header("cache-control", "no-store");
    await s.hosts.testDiscord(req.params.id);
    return { ok: true };
  });
  function dashboardOwner(req: FastifyRequest) {
    requireRole(req.user, "owner");
    const session = s.sessions.currentId(req);
    if (!session) throw new HttpError(401, "Sign in again to manage containers.");
    return { userId: req.user.id, session };
  }
  app.post<{ Params: { id: string } }>("/api/servers/:id/preview", async (req, reply) => {
    const owner = dashboardOwner(req);
    reply.header("cache-control", "no-store");
    const selection = z
      .object({ target: Target, action: z.enum(["start", "stop", "restart"]) })
      .strict()
      .parse(req.body);
    return s.hosts.previewContainer(req.params.id, owner, selection);
  });
  app.post<{ Params: { id: string } }>("/api/servers/:id/confirm", async (req, reply) => {
    const owner = dashboardOwner(req);
    reply.header("cache-control", "no-store");
    const { planId } = z.object({ planId: z.string().uuid() }).strict().parse(req.body);
    // The connector might not poll until several seconds after confirmation.
    return s.hosts.confirmContainer(req.params.id, owner, planId, async () => {
      const current = await s.sessions.user(req);
      return current?.role === "owner" && current.id === owner.userId && !reply.raw.destroyed;
    });
  });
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
  app.post<{ Params: { id: string } }>(
    "/api/servers/:id/logs",
    { bodyLimit: 500 },
    async (req, reply) => {
      requireRole(req.user, "owner");
      reply.header("cache-control", "no-store");
      const { target } = z.object({ target: Target }).strict().parse(req.body);
      const id = req.params.id;
      await s.audit.record({
        userId: req.user.id,
        crewMemberId: null,
        action: "server.logs",
        summary: "Requested recent container logs",
        decision: null,
        detail: { id, target },
      });
      return s.hosts.logs.read(id, target, async () => {
        const owner = await s.sessions.user(req);
        return !reply.raw.destroyed && owner?.id === req.user.id && owner.role === "owner";
      });
    },
  );
  app.post(HOST_POLL, { bodyLimit: 180_000 }, (req, reply) => {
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

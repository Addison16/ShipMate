import type { LogsDto } from "@shipmate/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../auth.js";
import type { ServerLog } from "../server-log.js";

/** Settings > Logs (owner only): Shipmate's own log and its restarts, keys hidden. */
export async function logRoutes(app: FastifyInstance, log: ServerLog) {
  app.get("/api/logs", async (req): Promise<LogsDto> => {
    requireRole(req.user, "owner");
    const q = z
      .object({
        problems: z.enum(["0", "1"]).optional(),
        limit: z.coerce.number().int().min(1).max(2000).optional(),
      })
      .parse(req.query);
    return {
      lines: log.lines({ problems: q.problems === "1", limit: q.limit ?? 300 }),
      restarts: log.restarts(),
    };
  });

  app.get("/api/logs/download", async (req, reply) => {
    requireRole(req.user, "owner");
    const restarts = log
      .restarts()
      .map(
        (r) =>
          `${r.at} start (${r.kind}${r.version ? `, ${r.version}` : ""})${r.detail ? `\n${r.detail}` : ""}`,
      )
      .join("\n");
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    return reply
      .header("content-type", "text/plain; charset=utf-8")
      .header("content-disposition", `attachment; filename="shipmate-log-${stamp}.txt"`)
      .header("cache-control", "no-store")
      .send(
        `== Starts, newest first ==\n${restarts || "(none recorded)"}\n\n== Log ==\n${log.text()}\n`,
      );
  });
}

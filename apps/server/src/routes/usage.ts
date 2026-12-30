import { LOCAL_LOOKUP_MODES, MAX_BACKUP_MODELS, ModelRef, type SettingsDto } from "@shipmate/core";
import { CAPTAIN_SLUG } from "@shipmate/crew";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { HttpError, requireRole } from "../auth.js";
import { MAX_APP_SIZE_MB } from "../services/published-apps.js";
import { MAX_TASKS_AT_ONCE } from "../services/tasks.js";
import { currentMonth } from "../services/usage.js";
import type { Services } from "../services.js";

const UsageQuery = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  scope: z.enum(["me", "all"]).default("me"),
});

export async function usageRoutes(app: FastifyInstance, s: Services) {
  /** Members see their own usage; scope=all (everyone's) needs admin or owner. */
  const parse = (req: FastifyRequest) => {
    const q = UsageQuery.parse(req.query);
    if (q.scope === "all") requireRole(req.user, "admin");
    return {
      month: q.month ?? currentMonth(),
      userId: q.scope === "me" ? req.user.id : undefined,
    };
  };

  app.get("/api/usage", async (req) => {
    const { month, userId } = parse(req);
    return s.usage.summary(month, {
      ...(userId ? { userId } : {}),
      crewCapUsd: (slug) => {
        try {
          return s.crew.folder(slug).manifest.monthlyCapUsd ?? null;
        } catch {
          return null; // retired or removed crew folder
        }
      },
    });
  });

  app.get("/api/usage/export", async (req, reply) => {
    const { month, userId } = parse(req);
    const csv = await s.usage.exportCsv(month, userId);
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header(
        "content-disposition",
        `attachment; filename="shipmate-usage-${month}${userId ? "-me" : ""}.csv"`,
      )
      .header("cache-control", "no-store")
      .send(csv);
  });
}

/** GET /api/settings's body; also returned by routes that change a setting. */
export async function settingsDto(s: Services): Promise<SettingsDto> {
  const settings = await s.settings.get();
  return {
    captainName: s.crew.captain().manifest.name,
    captainSlug: CAPTAIN_SLUG,
    defaultModel: settings.defaultModel,
    backupModels: await s.settings.backupModels(),
    mcpEnabled: s.mcp.isEnabled,
    visionModel: settings.visionModel,
    localReasoning: settings.localReasoning,
    localLookupMode: settings.localLookupMode,
    localReviewer: settings.localReviewer,
    localSimpleModel: settings.localSimpleModel,
    localComplexModel: settings.localComplexModel,
    learnSolutions: settings.learnSolutions,
    tasksAtOnce: await s.tasks.atOnce(),
    appSizeMb: await s.bridge.publishedApps.sizeLimitMb(),
  };
}

export async function settingsRoutes(app: FastifyInstance, s: Services) {
  const dto = () => settingsDto(s);

  app.get("/api/settings", dto);

  app.put("/api/settings", async (req) => {
    requireRole(req.user, "owner");
    const body = z
      .object({
        captainName: z.string().trim().min(1).max(60).optional(),
        defaultModel: z
          .string()
          .regex(/^[a-z0-9-]+\/.+$/)
          .optional(),
        visionModel: z
          .string()
          .regex(/^([a-z0-9-]+\/.+)?$/)
          .optional(),
        backupModels: z.array(ModelRef).max(MAX_BACKUP_MODELS).optional(),
        localReasoning: z.enum(["off", "auto", "thorough"]).optional(),
        localLookupMode: z.enum(LOCAL_LOOKUP_MODES).optional(),
        localReviewer: z.string().trim().max(512).optional(),
        localSimpleModel: z.string().trim().max(512).optional(),
        localComplexModel: z.string().trim().max(512).optional(),
        learnSolutions: z.boolean().optional(),
        tasksAtOnce: z.number().int().min(1).max(MAX_TASKS_AT_ONCE).optional(),
        appSizeMb: z.number().int().min(1).max(MAX_APP_SIZE_MB).optional(),
      })
      .parse(req.body);
    const { tasksAtOnce, appSizeMb, backupModels, ...rest } = body;
    if (body.localReviewer && !(await s.providers.localReviewer(body.localReviewer))) {
      throw new HttpError(400, "Choose an available local model or a free OpenRouter reviewer.");
    }
    for (const ref of [body.localSimpleModel, body.localComplexModel]) {
      if (!ref) continue;
      const model = await s.providers.localReviewer(ref);
      if (!model || !s.providers.isSelfHosted(model.provider))
        throw new HttpError(400, "Choose an available model from one of your own servers.");
    }
    await s.settings.set(rest);
    if (backupModels !== undefined) {
      // In order, without repeats or the default model itself (this is the default's list).
      const { defaultModel } = await s.settings.get();
      await s.settings.setBackupModels(
        [...new Set(backupModels)].filter((r) => r !== "default" && r !== defaultModel),
      );
    }
    if (tasksAtOnce !== undefined) await s.tasks.setAtOnce(tasksAtOnce);
    if (appSizeMb !== undefined) await s.bridge.publishedApps.setSizeLimitMb(appSizeMb);
    if (body.captainName) await s.crew.renameCaptain(body.captainName);
    return dto();
  });
}

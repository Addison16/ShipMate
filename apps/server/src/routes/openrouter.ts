import type { OpenRouterModelDto, OpenRouterResponse } from "@shipmate/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../auth.js";
import type { Services } from "../services.js";

/** The OpenRouter page: balance, spend, Shipmate's limit and which models to offer. */
export async function openrouterRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/openrouter", async (req): Promise<OpenRouterResponse> => {
    requireRole(req.user, "admin");
    return s.openrouter.status();
  });

  app.get(
    "/api/openrouter/models",
    async (req): Promise<{ models: OpenRouterModelDto[]; live: boolean }> => {
      requireRole(req.user, "admin");
      return s.openrouter.models();
    },
  );

  app.put("/api/openrouter/settings", async (req): Promise<OpenRouterResponse> => {
    requireRole(req.user, "owner");
    const body = z
      .object({
        budgetUsd: z.number().min(0).max(1_000_000).nullable().optional(),
        models: z.array(z.string().trim().min(1).max(200)).max(1000).optional(),
        managementKey: z.string().max(4000).optional(),
      })
      .parse(req.body);
    return s.openrouter.save(body);
  });
}

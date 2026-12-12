import type { CodexCliStatusDto } from "@shipmate/core";
import { CODEX_SIGN_IN_COMMAND } from "@shipmate/crew";
import type { FastifyInstance } from "fastify";
import { requireRole } from "../auth.js";
import { codexModels, discoverCodex } from "../codex-cli-turn.js";
import type { Services } from "../services.js";

/** Status of the Codex CLI backend (no `_services` needed: it only asks the binary). */
export async function codexCliRoutes(app: FastifyInstance, _services: Services) {
  app.route({
    method: ["GET", "POST"],
    url: "/api/codex-cli",
    handler: async (req): Promise<{ codexCli: CodexCliStatusDto }> => {
      requireRole(req.user, "admin");
      const s = await discoverCodex(req.method === "POST");
      return {
        codexCli: {
          installed: s.installed,
          version: s.version,
          signedIn: s.signedIn,
          authMethod: s.authMethod,
          configDir: s.configDir,
          models: codexModels(),
          modelsStale: s.modelsStale,
          signInCommand: CODEX_SIGN_IN_COMMAND,
        },
      };
    },
  });
}

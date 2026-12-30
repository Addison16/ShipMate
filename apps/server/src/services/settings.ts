import {
  DEFAULT_LOCAL_LOOKUP_MODE,
  LOCAL_LOOKUP_MODES,
  type LocalLookupMode,
  type LocalReasoning,
} from "@shipmate/core";
import type { Db } from "@shipmate/db";
import { settings } from "@shipmate/db";
import { eq, inArray } from "drizzle-orm";

export interface InstanceSettings {
  captainName: string;
  defaultModel: string;
  /** Model for photos when a crew member's cannot see images; "" = pick automatically. */
  visionModel: string;
  localReasoning: LocalReasoning;
  localLookupMode: LocalLookupMode;
  localReviewer: string;
  localSimpleModel: string;
  localComplexModel: string;
  learnSolutions: boolean;
}

export const DEFAULT_SETTINGS: InstanceSettings = {
  captainName: "Captain",
  defaultModel: "anthropic/claude-sonnet-5-5",
  visionModel: "",
  localReasoning: "auto",
  localLookupMode: DEFAULT_LOCAL_LOOKUP_MODE,
  localReviewer: "",
  localSimpleModel: "",
  localComplexModel: "",
  learnSolutions: true,
};

const BACKUP_MODELS_KEY = "backupModels";

/** Instance settings stored one key per row; unknown keys fall back to defaults. */
export class SettingsService {
  constructor(private readonly db: Db) {}

  async get(): Promise<InstanceSettings> {
    // Avoid loading artwork and encrypted connector settings on every model request.
    const rows = await this.db
      .select()
      .from(settings)
      .where(inArray(settings.key, Object.keys(DEFAULT_SETTINGS)));
    const out = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      if (row.key === "learnSolutions") out.learnSolutions = row.value === true;
      if (typeof row.value !== "string") continue;
      if (row.key === "localReasoning") {
        if (row.value === "auto" || row.value === "off" || row.value === "thorough") {
          out.localReasoning = row.value;
        }
      } else if (row.key === "localLookupMode") {
        out.localLookupMode =
          LOCAL_LOOKUP_MODES.find((mode) => mode === row.value) ?? DEFAULT_LOCAL_LOOKUP_MODE;
      } else if (
        row.key === "captainName" ||
        row.key === "defaultModel" ||
        row.key === "visionModel" ||
        row.key === "localReviewer" ||
        row.key === "localSimpleModel" ||
        row.key === "localComplexModel"
      ) {
        out[row.key] = row.value;
      }
    }
    return out;
  }

  async set(
    patch: { [K in keyof InstanceSettings]?: InstanceSettings[K] | undefined },
  ): Promise<InstanceSettings> {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      await this.db
        .insert(settings)
        .values({ key, value })
        .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
    }
    return this.get();
  }

  /** The crew default's backup models (Settings), tried in order when a model hits a limit. */
  async backupModels(): Promise<string[]> {
    const v = await this.getJson<unknown>(BACKUP_MODELS_KEY);
    return Array.isArray(v) ? v.filter((r): r is string => typeof r === "string") : [];
  }

  async setBackupModels(refs: string[]): Promise<string[]> {
    await this.setJson(BACKUP_MODELS_KEY, refs);
    return refs;
  }

  /** A feature's settings stored as one JSON value under `key` (e.g. "oidc"), or null. */
  async getJson<T>(key: string): Promise<T | null> {
    const [row] = await this.db.select().from(settings).where(eq(settings.key, key)).limit(1);
    return row ? (row.value as T) : null;
  }

  async setJson(key: string, value: unknown): Promise<void> {
    await this.db
      .insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  }
}

import { createReadStream, existsSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BackupDto, BackupSettingsDto } from "@shipmate/core";
import { SHIPMATE_VERSION } from "@shipmate/core";
import {
  BACKUP_NAME_RE,
  backupFileName,
  backupTrigger,
  buildMigrationLevel,
  createBackup,
  type Db,
  readBackupManifest,
  restoreBackup,
} from "@shipmate/db";
import { Cron } from "croner";
import { HttpError } from "../auth.js";
import type { AuditService } from "./audit.js";
import type { SettingsService } from "./settings.js";

const SETTINGS_KEY = "backups";
export const DEFAULT_BACKUP_SETTINGS = { hour: 3 as number | null, timezone: "UTC", keep: 7 };

/**
 * Backups of the database and the data folder, written to the backups folder (inside the data
 * volume by default). A nightly job runs at `hour`; only scheduled backups are pruned to the
 * newest `keep`, so manual and CLI backups stay until someone deletes them.
 */
export class BackupService {
  #job: Cron | null = null;
  #running: Promise<BackupDto> | null = null;
  #started = false;
  #restoring = false;

  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly dataDir: string,
    readonly dir: string,
    /** What a restore needs; without it, restoring from Settings is off. */
    private readonly restorer?: {
      databaseUrl: string;
      /** Ends the process so the container starts Shipmate again on the restored data. */
      restart: () => void;
      /** Stop everything that writes (chats, routines, chat apps) before the data is replaced. */
      quiesce?: () => Promise<void>;
    },
  ) {}

  async getSettings(): Promise<BackupSettingsDto> {
    // Schedules saved before time zones were kept hold only an hour in UTC.
    const stored = await this.settings.getJson<
      Partial<BackupSettingsDto> & { hourUtc?: number | null }
    >(SETTINGS_KEY);
    const hour = stored?.hour === undefined ? stored?.hourUtc : stored.hour;
    return {
      hour: hour === undefined ? DEFAULT_BACKUP_SETTINGS.hour : hour,
      timezone: stored?.timezone ?? DEFAULT_BACKUP_SETTINGS.timezone,
      keep: stored?.keep ?? DEFAULT_BACKUP_SETTINGS.keep,
      dir: this.dir,
    };
  }

  async updateSettings(patch: {
    hour?: number | null | undefined;
    timezone?: string | undefined;
    keep?: number | undefined;
  }): Promise<BackupSettingsDto> {
    const current = await this.getSettings();
    const next = {
      hour: patch.hour === undefined ? current.hour : patch.hour,
      timezone: patch.timezone ?? current.timezone,
      keep: patch.keep ?? current.keep,
    };
    await this.settings.setJson(SETTINGS_KEY, next);
    if (this.#started) this.#schedule(next);
    return { ...next, dir: this.dir };
  }

  async list(): Promise<BackupDto[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return [];
    }
    const out: BackupDto[] = [];
    for (const name of names) {
      if (!BACKUP_NAME_RE.test(name)) continue;
      const st = await stat(join(this.dir, name)).catch(() => null);
      if (!st?.isFile()) continue;
      out.push({
        name,
        sizeBytes: st.size,
        createdAt: st.mtime.toISOString(),
        trigger: backupTrigger(name),
      });
    }
    return out.sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name),
    );
  }

  /** Back up now. One backup runs at a time; a second request waits for and shares it. */
  run(trigger: "manual" | "scheduled", userId: string | null = null): Promise<BackupDto> {
    if (this.#running) return this.#running;
    this.#running = this.#run(trigger, userId).finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #run(trigger: "manual" | "scheduled", userId: string | null): Promise<BackupDto> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const now = new Date();
    let name = backupFileName(trigger, now);
    for (let n = 2; existsSync(join(this.dir, name)); n++) name = backupFileName(trigger, now, n);
    const result = await createBackup({
      db: this.db,
      dataDir: this.dataDir,
      outFile: join(this.dir, name),
      trigger,
      version: SHIPMATE_VERSION,
      exclude: [this.dir],
    });
    await this.audit.record({
      userId,
      crewMemberId: null,
      action: "backup.create",
      summary: `Backup ${name} (${trigger})`,
      decision: null,
      detail: { name, sizeBytes: result.sizeBytes },
    });
    if (trigger === "scheduled") await this.prune();
    return {
      name,
      sizeBytes: result.sizeBytes,
      createdAt: result.manifest.createdAt,
      trigger,
    };
  }

  /** Delete scheduled backups beyond the newest `keep`. */
  async prune(): Promise<string[]> {
    const { keep } = await this.getSettings();
    const old = (await this.list()).filter((b) => b.trigger === "scheduled").slice(keep);
    for (const b of old) await rm(join(this.dir, b.name), { force: true });
    return old.map((b) => b.name);
  }

  /** The absolute path of an existing backup, after strict name checks. */
  async file(name: string): Promise<{ path: string; size: number }> {
    if (!BACKUP_NAME_RE.test(name)) throw new HttpError(400, "invalid backup name");
    const path = join(this.dir, name);
    if (resolve(path) !== resolve(this.dir, name)) throw new HttpError(400, "invalid backup name");
    const st = await stat(path).catch(() => null);
    if (!st?.isFile()) throw new HttpError(404, "no such backup");
    return { path, size: st.size };
  }

  async stream(name: string) {
    const { path, size } = await this.file(name);
    return { stream: createReadStream(path), size };
  }

  async remove(name: string, userId: string | null = null): Promise<void> {
    const { path } = await this.file(name);
    await rm(path, { force: true });
    await this.audit.record({
      userId,
      crewMemberId: null,
      action: "backup.delete",
      summary: `Deleted backup ${name}`,
      decision: null,
    });
  }

  /**
   * Replace the database and the data folder with a backup, then restart. A backup of how
   * things are now is made first, so a restore can itself be undone. Shipmate has to restart
   * afterwards: everything it holds in memory (sign-ins, schedules, keys) is from before.
   */
  async restore(name: string, userId: string): Promise<{ safety: BackupDto }> {
    if (!this.restorer) throw new HttpError(400, "restoring is not available on this install");
    if (this.#restoring) throw new HttpError(409, "a restore is already running");
    // Taken before the first wait, so two requests arriving together cannot both get in.
    this.#restoring = true;
    try {
      const { path } = await this.file(name);
      let manifest: Awaited<ReturnType<typeof readBackupManifest>>;
      try {
        manifest = await readBackupManifest(path);
      } catch {
        throw new HttpError(400, "that file is not a Shipmate backup");
      }
      const build = buildMigrationLevel();
      if (manifest.migrations.count > build.count) {
        throw new HttpError(
          400,
          `This backup was made by a newer Shipmate (${manifest.shipmateVersion}). Update Shipmate first, then restore.`,
        );
      }
      const safety = await this.run("manual", userId);
      // Chats, routines and chat apps stop here and stay stopped until the restart, so nothing
      // from before the restore is written on top of the restored data.
      await this.restorer.quiesce?.();
      await restoreBackup({
        url: this.restorer.databaseUrl,
        dataDir: this.dataDir,
        file: path,
        keep: [this.dir],
      });
      // Written after the restore so it survives it; the person may not exist in the backup.
      const event = {
        crewMemberId: null,
        action: "backup.restore",
        summary: `Restored ${name} (kept ${safety.name} first)`,
        decision: null,
        detail: { name, safety: safety.name },
      };
      await this.audit
        .record({ ...event, userId })
        .catch(() => this.audit.record({ ...event, userId: null }))
        .catch(() => {});
      // After the reply has gone out.
      setTimeout(() => this.restorer?.restart(), 1500).unref?.();
      return { safety };
    } catch (err) {
      this.#restoring = false;
      throw err;
    }
  }

  /** True from the start of a restore until Shipmate restarts; changes are refused meanwhile. */
  get restoring(): boolean {
    return this.#restoring;
  }

  // ---------- schedule ----------

  async start(): Promise<void> {
    this.#started = true;
    this.#schedule(await this.getSettings());
  }

  async stop(): Promise<void> {
    this.#started = false;
    this.#job?.stop();
    this.#job = null;
    await this.#running?.catch(() => {});
  }

  /** When the nightly job runs next; null when off. */
  nextRun(): Date | null {
    return this.#job?.nextRun() ?? null;
  }

  #schedule({ hour, timezone }: { hour: number | null; timezone: string }) {
    this.#job?.stop();
    this.#job = null;
    if (hour === null) return;
    this.#job = new Cron(`0 ${hour} * * *`, { timezone, protect: true }, () => {
      void this.run("scheduled").catch(() => {});
    });
  }
}

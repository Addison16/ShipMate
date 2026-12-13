import type { HealthDto, ReleaseStatusDto } from "@shipmate/core";
import { HttpError } from "../auth.js";
import { type HealthDeps, runChecks, type SeenAddress } from "./checks.js";
import type { ReleaseChecker } from "./releases.js";
import type { Updater } from "./updater.js";

/** The Health page: version and releases, checks, and the update path. */
export class HealthService {
  #updateStartedAt = 0;

  constructor(
    private readonly deps: HealthDeps,
    readonly releases: ReleaseChecker,
    readonly updater: Updater,
    private readonly version: string,
  ) {}

  async releaseStatus(refresh = false): Promise<ReleaseStatusDto> {
    return { version: this.version, release: await this.releases.check(refresh) };
  }

  async report(refresh = false, seen?: SeenAddress): Promise<HealthDto> {
    const [status, checks] = await Promise.all([
      this.releaseStatus(refresh),
      runChecks(this.deps, seen),
    ]);
    const { self: _self, ...update } = await this.updater.plan(
      status.release.latest?.version ?? null,
    );
    return {
      ...status,
      checks,
      update,
      checkedAt: new Date().toISOString(),
    };
  }

  /** Start the one-click update; refuses a second one while the first is likely running. */
  async update(): Promise<{ helper: string }> {
    if (Date.now() - this.#updateStartedAt < 5 * 60_000) {
      throw new HttpError(409, "An update is already running; Shipmate restarts when it is done.");
    }
    // Claim the slot before the first await, so a second click (or a second owner) arriving
    // while the helper is being pulled and created cannot start another one.
    this.#updateStartedAt = Date.now();
    try {
      const release = await this.releases.check();
      return await this.updater.run(release.latest?.version ?? null);
    } catch (err) {
      this.#updateStartedAt = 0;
      if (err instanceof HttpError) throw err;
      throw new HttpError(409, (err as Error).message);
    }
  }
}

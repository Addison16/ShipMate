import { randomUUID } from "node:crypto";
import {
  DOCKER_SANDBOXES,
  type SandboxIsolationCheckDto,
  type SandboxIsolationDto,
  type SandboxRuntimeDto,
  type SbxStatusDto,
  type UpdateSandboxIsolationRequest,
} from "@shipmate/core";
import { HttpError } from "../auth.js";
import type { SettingsService } from "../services/settings.js";
import { type DockerClient, DockerError } from "./docker.js";

/** The owner's choice, stored under one settings key. */
const KEY = "shipyard.isolation";
/** Docker runtime names: letters, digits, dots, dashes, underscores (e.g. io.containerd.kata.v2). */
const RUNTIME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/** Runtimes that are plain containers, so not worth offering as a choice. */
const PLAIN = new Set(["runc", "crun", "io.containerd.runc.v2", "io.containerd.runc.v1", "youki"]);

interface Stored {
  runtime: string | null;
  fallback: boolean;
  sbxUsername?: string | null;
  sbxPolicy?: "balanced" | "allow-all";
}

export interface IsolationChoice {
  /**
   * The runtime new sandboxes use; null = the engine's default (a normal container).
   * DOCKER_SANDBOXES picks Docker Sandboxes (sbx) instead of a Docker runtime.
   */
  runtime: string | null;
  /** Start a normal container when the runtime fails. */
  fallback: boolean;
  sbxUsername: string | null;
  sbxPolicy: "balanced" | "allow-all";
}

const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** Plain words for a runtime name. */
export function describeRuntime(name: string): SandboxRuntimeDto {
  if (/kata/i.test(name)) {
    return { name, label: "Small VM per sandbox (Kata Containers)", kind: "vm" };
  }
  if (/runsc|gvisor/i.test(name)) {
    return { name, label: "gVisor (own sandboxed kernel)", kind: "gvisor" };
  }
  if (/firecracker|fc-|clh|cloud-hypervisor|qemu|vm/i.test(name)) {
    return { name, label: `VM runtime (${name})`, kind: "vm" };
  }
  return { name, label: name, kind: "other" };
}

export function validRuntime(value: string | null | undefined): string | null {
  const v = value?.trim() ?? "";
  if (!v) return null;
  if (!RUNTIME.test(v)) throw new HttpError(400, "runtime: not a valid runtime name");
  return v;
}

/**
 * Which container runtime sandboxes use. The environment (SHIPMATE_SANDBOX_RUNTIME) gives the
 * default; the owner can pick another in Settings. Fallback to a normal container is on unless
 * turned off.
 */
export class IsolationStore {
  readonly fromEnv: string | null;
  #lastFallback: { at: string; project: string; reason: string } | null = null;

  constructor(
    private readonly settings: SettingsService,
    envRuntime: string | undefined,
  ) {
    this.fromEnv = envRuntime?.trim() && RUNTIME.test(envRuntime.trim()) ? envRuntime.trim() : null;
  }

  async resolve(): Promise<IsolationChoice> {
    const stored = await this.settings.getJson<Stored>(KEY);
    if (!stored) {
      return { runtime: this.fromEnv, fallback: true, sbxUsername: null, sbxPolicy: "balanced" };
    }
    return {
      runtime: stored.runtime,
      fallback: stored.fallback !== false,
      sbxUsername: stored.sbxUsername ?? null,
      sbxPolicy: stored.sbxPolicy === "allow-all" ? "allow-all" : "balanced",
    };
  }

  /** Docker Sandboxes is picked (not a Docker runtime). */
  async usesSbx(): Promise<boolean> {
    return (await this.resolve()).runtime === DOCKER_SANDBOXES;
  }

  async save(req: UpdateSandboxIsolationRequest): Promise<IsolationChoice> {
    const before = await this.resolve();
    let sbxUsername = before.sbxUsername;
    if (req.sbxUsername !== undefined) {
      const u = req.sbxUsername.trim();
      if (u && !USERNAME.test(u))
        throw new HttpError(400, "sbxUsername: not a Docker account name");
      sbxUsername = u || null;
    }
    const stored: Stored = {
      runtime: validRuntime(req.runtime),
      fallback: req.fallback !== false,
      sbxUsername,
      sbxPolicy: req.sbxPolicy ?? before.sbxPolicy,
    };
    await this.settings.setJson(KEY, stored);
    this.#lastFallback = null;
    return {
      runtime: stored.runtime,
      fallback: stored.fallback,
      sbxUsername,
      sbxPolicy: stored.sbxPolicy ?? "balanced",
    };
  }

  noteFallback(project: string, reason: string) {
    this.#lastFallback = { at: new Date().toISOString(), project, reason: reason.slice(0, 300) };
  }

  get lastFallback() {
    return this.#lastFallback;
  }

  async dto(docker: DockerClient, sbx: SbxStatusDto): Promise<SandboxIsolationDto> {
    const choice = await this.resolve();
    const listed = await docker
      .info()
      .then((i) => i.runtimes)
      .catch(() => [] as string[]);
    const names = listed.filter((n) => !PLAIN.has(n));
    // A shim runtime (io.containerd.kata.v2) is not listed but may still be the choice.
    if (choice.runtime && choice.runtime !== DOCKER_SANDBOXES && !names.includes(choice.runtime)) {
      names.push(choice.runtime);
    }
    return {
      runtime: choice.runtime,
      fromEnv: this.fromEnv,
      fallback: choice.fallback,
      available: names.map(describeRuntime),
      lastFallback: this.#lastFallback,
      sbx,
    };
  }
}

/**
 * Start a throwaway sandbox with the runtime and compare its kernel with the host's: a VM
 * (or gVisor) reports its own. Never throws; removes the test container.
 */
export async function probeRuntime(
  docker: DockerClient,
  runtime: string | null,
  image: string,
): Promise<SandboxIsolationCheckDto> {
  const out: SandboxIsolationCheckDto = {
    ok: false,
    runtime,
    sandboxKernel: null,
    hostKernel: null,
    ownKernel: false,
    error: null,
  };
  let id: string | null = null;
  try {
    out.hostKernel = (await docker.info()).kernelVersion || null;
    await docker.ensureImage(image);
    id = await docker.createContainer(`shipmate-isolation-test-${randomUUID().slice(0, 8)}`, {
      Image: image,
      Cmd: ["sleep", "60"],
      Labels: { "shipmate.isolation-test": "1" },
      HostConfig: {
        Init: true,
        AutoRemove: false,
        ...(runtime ? { Runtime: runtime } : {}),
      },
    });
    await docker.startContainer(id);
    const r = await docker.run(id, ["uname", "-r"]);
    out.sandboxKernel = r.output.trim() || null;
    out.ok = r.exitCode === 0 && Boolean(out.sandboxKernel);
    out.ownKernel = Boolean(
      out.sandboxKernel && out.hostKernel && out.sandboxKernel !== out.hostKernel,
    );
    if (!out.ok) out.error = "The test sandbox started but could not report its kernel.";
  } catch (err) {
    out.error = runtimeError(err, runtime);
  } finally {
    if (id) await docker.removeContainer(id).catch(() => {});
  }
  return out;
}

/** A short reason a runtime failed, in plain words where the cause is common. */
export function runtimeError(err: unknown, runtime: string | null): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/unknown or invalid runtime|runtime .* not (found|registered)|unknown runtime/i.test(msg)) {
    return `The sandbox engine has no runtime called "${runtime}". Install it on the host and add it to Docker's daemon.json.`;
  }
  if (/\/dev\/kvm|kvm/i.test(msg)) {
    return "The VM could not start: /dev/kvm is missing or not usable. Turn on virtualization (VT-x/AMD-V) for the host.";
  }
  if (
    /binary not installed|executable file not found|shim.*(not found|does not exist)/i.test(msg)
  ) {
    return `Docker could not find the "${runtime}" runtime's program on the host.`;
  }
  return (err instanceof DockerError ? msg : `Could not start a test sandbox: ${msg}`).slice(
    0,
    300,
  );
}

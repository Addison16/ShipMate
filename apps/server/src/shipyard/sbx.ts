import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { release } from "node:os";
import { join, relative, sep } from "node:path";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { SANDBOX_WORKDIR } from "./docker.js";

/**
 * Docker Sandboxes (`sbx`): each sandbox is its own microVM with its own kernel
 * (https://docs.docker.com/ai/sandboxes/). Shipmate drives the official `sbx` CLI, which
 * `install-sbx` unpacks into the data folder. Docker supports it on Ubuntu 24.04+ only, so
 * inside Shipmate's container (Debian) it is experimental.
 */

/** Exit status `sbx exec` uses when it could not run the command at all. */
const SBX_FAILED = 125;

export interface SbxOptions {
  /** The sbx binary. */
  bin: string;
  /** Where sbx keeps its state, sign-in and sandboxes (XDG folders point here). */
  home: string;
  /** The KVM device sbx needs (tests point it elsewhere). */
  kvm?: string;
}

export interface SbxResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export class SbxError extends Error {}

/** Where `install-sbx` puts the CLI, else `sbx` on PATH. */
export function defaultSbxOptions(dataDir: string, env = process.env): SbxOptions {
  const home = env.SHIPMATE_SBX_HOME || join(dataDir, "sbx");
  const bin = env.SHIPMATE_SBX_PATH || join(home, "current", "usr", "bin", "sbx");
  return { bin, home, kvm: env.SHIPMATE_SBX_KVM || "/dev/kvm" };
}

/** A thin wrapper around the `sbx` CLI; every call is non-interactive. */
export class SbxCli {
  constructor(readonly o: SbxOptions) {}

  get installed(): boolean {
    return existsSync(this.o.bin);
  }

  get kvm(): boolean {
    return kvmUsable(this.o.kvm);
  }

  /** sbx's own folders live under Shipmate's data folder so they survive image updates. */
  env(): NodeJS.ProcessEnv {
    const h = this.o.home;
    for (const d of ["state", "cache", "config", "home"])
      mkdirSync(join(h, d), { recursive: true });
    return {
      ...process.env,
      HOME: join(h, "home"),
      XDG_STATE_HOME: join(h, "state"),
      XDG_CACHE_HOME: join(h, "cache"),
      XDG_CONFIG_HOME: join(h, "config"),
      // No usage data leaves a self-hosted install, and no browser is ever opened.
      SBX_NO_TELEMETRY: "1",
      SBX_NO_BROWSER: "1",
    };
  }

  /** Run sbx to completion. `--no-input` makes anything that would prompt fail instead. */
  run(args: string[], opts: { stdin?: string; timeoutMs?: number } = {}): Promise<SbxResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.o.bin, ["--no-input", ...args], {
        env: this.env(),
        stdio: ["pipe", "pipe", "pipe"],
      });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on("data", (d: Buffer) => out.push(d));
      child.stderr.on("data", (d: Buffer) => err.push(d));
      const timer = setTimeout(() => child.kill("SIGKILL"), opts.timeoutMs ?? 120_000);
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(new SbxError(`could not run sbx: ${e.message}`));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({
          code,
          stdout: Buffer.concat(out).toString("utf8"),
          stderr: Buffer.concat(err).toString("utf8"),
        });
      });
      child.stdin.end(opts.stdin ?? "");
    });
  }

  async #ok(args: string[], what: string, opts?: { stdin?: string; timeoutMs?: number }) {
    const r = await this.run(args, opts);
    if (r.code !== 0)
      throw new SbxError(`sbx could not ${what}: ${firstLines(r.stderr || r.stdout)}`);
    return r;
  }

  async version(): Promise<string> {
    const r = await this.#ok(["version"], "report its version", { timeoutMs: 15_000 });
    return firstLines(r.stdout, 1);
  }

  /** Sign in with a Docker personal access token (the token goes on stdin, never argv). */
  async login(username: string, token: string): Promise<void> {
    await this.#ok(["login", "--username", username, "--password-stdin"], "sign in to Docker", {
      stdin: `${token}\n`,
      timeoutMs: 60_000,
    });
  }

  async logout(): Promise<void> {
    await this.run(["logout", "--yes"], { timeoutMs: 60_000 });
  }

  /** The network preset; sbx asks on first use otherwise, which a server can't answer. */
  async policy(preset: SbxPolicy): Promise<void> {
    await this.#ok(["policy", "init", preset], "set its network policy", { timeoutMs: 60_000 });
  }

  /** Names of the sandboxes sbx knows. */
  async list(): Promise<Array<{ name: string; status: string }>> {
    const r = await this.#ok(["ls", "--json"], "list sandboxes", { timeoutMs: 60_000 });
    const parsed = JSON.parse(r.stdout || "[]") as unknown;
    const rows = Array.isArray(parsed) ? parsed : [];
    return rows
      .map((x) => x as { name?: unknown; status?: unknown; state?: unknown })
      .filter((x) => typeof x.name === "string")
      .map((x) => ({ name: x.name as string, status: String(x.status ?? x.state ?? "") }));
  }

  /**
   * A sandbox with no agent (the "shell" agent) and the folder mounted at the same path.
   * Startup pulls the template image and boots the VM, so it can take a few minutes.
   */
  async create(name: string, workspace: string): Promise<void> {
    await this.#ok(
      ["create", "--name", name, "--no-progress", "shell", workspace],
      "create a sandbox",
      {
        timeoutMs: 15 * 60_000,
      },
    );
  }

  async stop(name: string): Promise<void> {
    await this.run(["stop", name], { timeoutMs: 120_000 });
  }

  async remove(name: string): Promise<void> {
    await this.run(["rm", "--force", name], { timeoutMs: 120_000 });
  }

  /** Run a command to completion inside a sandbox. */
  async execRun(name: string, cmd: string[], user?: string): Promise<SbxResult> {
    return this.run(["exec", ...(user ? ["-u", user] : []), name, ...cmd], { timeoutMs: 120_000 });
  }
}

export type SbxPolicy = "balanced" | "allow-all";

/** Is /dev/kvm there and usable by this process? sbx needs it for local sandboxes. */
export function kvmUsable(path = "/dev/kvm"): boolean {
  try {
    accessSync(path, constants.R_OK | constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** The path inside the sandbox for a host path in the workspace (same path: sbx mounts it there). */
export function sbxPath(hostWorkspace: string, cwd: string): string {
  const rel = relative(hostWorkspace, cwd);
  if (!rel || rel.startsWith("..") || rel.startsWith(sep)) return hostWorkspace;
  return join(hostWorkspace, rel);
}

/** "shipmate-<slug>": sbx names allow letters, digits, hyphens and periods. */
export function sbxName(slug: string): string {
  return `shipmate-${slug}`.slice(0, 63);
}

/**
 * pi's bash backend on a Docker Sandbox: every command runs as `bash -lc <command>` inside the
 * project's microVM, never in Shipmate's container.
 */
export class SbxSandbox implements BashOperations {
  constructor(
    private readonly cli: SbxCli,
    private readonly hostWorkspace: string,
    private readonly ensure: () => Promise<string>,
  ) {}

  exec: BashOperations["exec"] = async (command, cwd, { onData, signal, timeout }) => {
    if (signal?.aborted) throw new Error("aborted");
    const name = await this.ensure();
    const marker = `SHIPMATE_EXEC=${randomUUID()}`;
    const child = spawn(
      this.cli.o.bin,
      [
        "--no-input",
        "exec",
        "--no-progress",
        "-w",
        sbxPath(this.hostWorkspace, cwd),
        "-e",
        marker,
        name,
        "bash",
        "-lc",
        command,
      ],
      { env: this.cli.env(), stdio: ["ignore", "pipe", "pipe"] },
    );
    let timedOut = false;
    let killing: Promise<unknown> | undefined;
    const kill = () => {
      killing ??= this.cli
        .execRun(name, ["sh", "-c", killScript(marker)])
        .catch(() => {})
        .finally(() => child.kill("SIGKILL"));
    };
    const timer =
      timeout && timeout > 0
        ? setTimeout(() => {
            timedOut = true;
            kill();
          }, timeout * 1000)
        : undefined;
    signal?.addEventListener("abort", kill, { once: true });
    const errTail: Buffer[] = [];
    try {
      child.stdout.on("data", (d: Buffer) => onData(d));
      child.stderr.on("data", (d: Buffer) => {
        errTail.push(d);
        if (errTail.length > 20) errTail.shift();
        onData(d);
      });
      const code = await new Promise<number | null>((resolve, reject) => {
        child.on("error", reject);
        child.on("close", (c) => resolve(c));
      });
      if (killing) await killing;
      if (signal?.aborted) throw new Error("aborted");
      if (timedOut) throw new Error(`timeout:${timeout}`);
      if (code === SBX_FAILED) {
        throw new SbxError(
          `sbx could not run the command: ${firstLines(Buffer.concat(errTail).toString())}`,
        );
      }
      return { exitCode: code };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", kill);
    }
  };
}

function killScript(marker: string) {
  return `for p in /proc/[0-9]*; do grep -qsz '^${marker}$' "$p/environ" 2>/dev/null && kill -9 "\${p#/proc/}" 2>/dev/null; done; true`;
}

/** Make `/workspace` point at the mounted project folder, so paths in prompts work. */
export async function linkWorkspace(cli: SbxCli, name: string, workspace: string) {
  await cli.execRun(name, ["ln", "-sfn", workspace, SANDBOX_WORKDIR], "root");
}

/**
 * Start a throwaway sandbox and read its kernel; a VM reports its own. Never throws, and
 * removes the test sandbox.
 */
export async function probeSbx(
  cli: SbxCli,
  scratchRoot: string,
): Promise<{
  ok: boolean;
  sandboxKernel: string | null;
  hostKernel: string;
  error: string | null;
}> {
  const hostKernel = release();
  if (!cli.installed) {
    return { ok: false, sandboxKernel: null, hostKernel, error: SBX_NOT_INSTALLED };
  }
  if (!cli.kvm) return { ok: false, sandboxKernel: null, hostKernel, error: NO_KVM };
  const name = `shipmate-test-${randomUUID().slice(0, 8)}`;
  mkdirSync(scratchRoot, { recursive: true });
  const dir = mkdtempSync(join(scratchRoot, "sbx-test-"));
  try {
    await cli.create(name, dir);
    const r = await cli.execRun(name, ["uname", "-r"]);
    const kernel = r.stdout.trim() || null;
    if (r.code !== 0 || !kernel) {
      return {
        ok: false,
        sandboxKernel: null,
        hostKernel,
        error: firstLines(r.stderr) || "no answer",
      };
    }
    return { ok: true, sandboxKernel: kernel, hostKernel, error: null };
  } catch (err) {
    return { ok: false, sandboxKernel: null, hostKernel, error: (err as Error).message };
  } finally {
    await cli.remove(name).catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}

export const SBX_NOT_INSTALLED =
  "Docker Sandboxes isn't installed. Run: docker exec -it shipmate install-sbx";
export const NO_KVM =
  "No /dev/kvm in the Shipmate container. Turn on virtualization on the server and add --device /dev/kvm to the container.";

function firstLines(text: string, n = 3): string {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, n)
    .join(" ")
    .slice(0, 300);
}

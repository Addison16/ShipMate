import { spawn } from "node:child_process";
import { chown, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { childEnv } from "@shipmate/crew";
import { closePrivateDirs } from "./codex-run.js";

/**
 * The image's user for the coordinator's shell (SHIPMATE_SHELL_UID/GID); null when unset. Not
 * the Codex user: that one owns Codex's sign-in.
 */
export function shellUser(
  env: NodeJS.ProcessEnv = process.env,
): { uid: number; gid: number } | null {
  const uid = Number(env.SHIPMATE_SHELL_UID);
  const gid = Number(env.SHIPMATE_SHELL_GID ?? env.SHIPMATE_SHELL_UID);
  const ok = (n: number) => Number.isInteger(n) && n > 0;
  if (!ok(uid) || !ok(gid)) return null;
  // Sharing the Codex user would hand the shell Codex's sign-in.
  if (uid === Number(env.SHIPMATE_CLI_UID)) return null;
  return { uid, gid };
}

/**
 * Shell commands for the full-access coordinator outside a Shipyard project. They run on the
 * Shipmate host, so instead of as Shipmate (root, which can read the encryption key and the
 * database) they run as the image's unprivileged shell user (SHIPMATE_SHELL_UID/GID, its own,
 * not the Codex user, which owns Codex's sign-in): it can read crew folders but change nothing
 * of Shipmate's, and can't open its keys, sign-ins (Codex's included), database, people's
 * memories, chats, files or project checkouts (see closePrivateDirs). Null when Shipmate is not
 * root or has no such user (outside the image, or an image from before it existed);
 * the coordinator's commands then keep asking a person first.
 */
export function limitedShell(env: NodeJS.ProcessEnv = process.env): BashOperations | null {
  if (process.getuid?.() !== 0) return null;
  const user = shellUser(env);
  if (!user) return null;
  return {
    exec: async (command, cwd, { onData, signal, timeout, env: callEnv }) => {
      if (signal?.aborted) throw new Error("aborted");
      await closePrivateDirs();
      const home = join(tmpdir(), "shipmate-shell-home");
      await mkdir(home, { recursive: true });
      await chown(home, user.uid, user.gid).catch(() => {});
      const child = spawn("bash", ["-c", command], {
        cwd,
        uid: user.uid,
        gid: user.gid,
        detached: true,
        env: { ...childEnv(callEnv ?? process.env), HOME: home, USER: "shipmate-shell" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const kill = () => {
        if (!child.pid) return;
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      };
      let timedOut = false;
      const timer =
        timeout && timeout > 0
          ? setTimeout(() => {
              timedOut = true;
              kill();
            }, timeout * 1000)
          : undefined;
      signal?.addEventListener("abort", kill, { once: true });
      child.stdout?.on("data", onData);
      child.stderr?.on("data", onData);
      try {
        const code = await new Promise<number | null>((resolve, reject) => {
          const done = (c: number | null, sig: NodeJS.Signals | null) =>
            resolve(c ?? (sig ? 128 + 9 : 1));
          child.once("error", reject);
          child.once("close", done);
          // A background process left running can hold the pipes open; don't wait on it.
          child.once("exit", (c, sig) => setTimeout(() => done(c, sig), 250).unref());
        });
        if (signal?.aborted) throw new Error("aborted");
        if (timedOut) throw new Error(`timeout:${timeout}`);
        return { exitCode: code };
      } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", kill);
      }
    },
  };
}

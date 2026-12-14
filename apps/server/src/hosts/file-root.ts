import type { BigIntStats } from "node:fs";
import { constants } from "node:fs";
import { type FileHandle, lstat, open, opendir, readFile, readlink, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { validSharedFileName as allowed, sensitiveFileName } from "@shipmate/core";
import { HttpError } from "../auth.js";
import type { Config } from "../config.js";
import { HostName } from "./policy.js";

// Linux O_PATH pins a name without opening a device or waiting on a FIFO.
// Node does not expose O_PATH in fs.constants. Fail closed without Linux procfs.
const O_PATH = 0o10000000;
const pinned = (f: FileHandle) => `/proc/self/fd/${f.fd}`;
const unavailable = () => new HttpError(404, "This file or folder is unavailable.");
const system = /^\/(?:etc|boot|proc|sys|dev|run|root|bin|sbin|usr|lib64?|app|data|var)(?:\/|$)/;
function regular(st: BigIntStats) {
  return st.isFile() && st.nlink === 1n && st.size <= BigInt(Number.MAX_SAFE_INTEGER);
}
export function fingerprint(st: BigIntStats) {
  return [st.dev, st.ino, st.size, st.ctimeNs, st.mtimeNs].join(":");
}
async function mount(file: FileHandle) {
  const text = await readFile(`/proc/self/fdinfo/${file.fd}`, "utf8");
  const id = /^mnt_id:\s*(\d+)$/m.exec(text)?.[1];
  if (!id) throw unavailable();
  return id;
}
function under(path: string, base: string) {
  return path === base || path.startsWith(`${base}/`);
}

// A direct bind mount is expected at the host folder. Reject common accidental
// aliases of system and Shipmate directories even when the mount has a safe name.
async function checkBase(file: FileHandle, config: Config) {
  const base = await file.stat({ bigint: true });
  const forbidden = [
    "/",
    "/etc",
    "/dev",
    "/proc",
    "/sys",
    "/root",
    "/boot",
    "/run",
    "/app",
    "/var",
    "/data",
    ...Object.values(config.dirs),
  ];
  const blocked = await Promise.all(
    forbidden.map((path) => stat(path, { bigint: true }).catch(() => null)),
  );
  if (blocked.some((st) => st?.dev === base.dev && st.ino === base.ino)) throw unavailable();
}

export class FileRoot {
  constructor(
    private readonly config: Config,
    private readonly name: string,
  ) {}
  // Resolve one component at a time relative to the previous descriptor. Never
  // open the user-supplied path again after validating its final inode.
  async #pin(path: string, folder: boolean, locations = false) {
    const root = this.config.SHIPMATE_FILE_ROOT;
    const data = resolve(this.config.dirs.root);
    // ":" cannot occur in an ordinary relative path. It identifies one
    // explicit mapping in <server>.locations, separate from the original
    // <server> directory. Only the internal root listing can open the parent.
    const mapped = path.startsWith(":");
    const parts = path ? (mapped ? path.slice(1) : path).split("/") : [];
    if (
      process.platform !== "linux" ||
      !root ||
      root === "/" ||
      system.test(root) ||
      root
        .slice(1)
        .split("/")
        .some((part) => part.startsWith(".") || sensitiveFileName(part)) ||
      under(root, data) ||
      under(data, root) ||
      !HostName.safeParse(this.name).success ||
      !allowed(this.name) ||
      (!folder && !path) ||
      parts.length > 32 ||
      !parts.every(allowed)
    )
      throw unavailable();
    const base = [
      ...root.slice(1).split("/"),
      mapped || locations ? `${this.name}.locations` : this.name,
    ];
    const all = [...base, ...parts];
    const boundary = base.length - 1 + Number(mapped);
    let current: FileHandle | undefined;
    let expected = "";
    let mountId = "";
    try {
      for (const [index, part] of all.entries()) {
        const dir = folder || index < all.length - 1;
        const next = await open(
          `${current ? pinned(current) : ""}/${part}`,
          O_PATH | constants.O_NOFOLLOW | (dir ? constants.O_DIRECTORY : 0),
        );
        const prior: FileHandle | undefined = current;
        current = next;
        await prior?.close();
        expected += `/${part}`;
        if (index === base.length - 1 || index === boundary) await checkBase(next, this.config);
        if (index === boundary) mountId = await mount(next);
        if (index > boundary && mountId !== (await mount(next))) throw unavailable();
      }
      if (!current || (await readlink(pinned(current))) !== expected) throw unavailable();
      const st = await current.stat({ bigint: true });
      if (folder ? !st.isDirectory() : !regular(st)) throw unavailable();
      return { file: current, st };
    } catch {
      await current?.close();
      throw unavailable();
    }
  }

  async download(path: string) {
    const { file, st } = await this.#pin(path, false);
    try {
      const source = await open(pinned(file), constants.O_RDONLY | constants.O_NONBLOCK);
      try {
        const now = await source.stat({ bigint: true });
        if (!regular(now) || fingerprint(now) !== fingerprint(st)) throw unavailable();
        return { source, st };
      } catch {
        await source.close();
        throw unavailable();
      }
    } catch {
      throw unavailable();
    } finally {
      await file.close();
    }
  }

  async list(path: string) {
    if (path) return this.#list(path, false);
    const [original, locations] = await Promise.all([
      this.#list("", false).catch(() => null),
      this.#list("", true).catch(() => null),
    ]);
    if (!original && !locations) throw unavailable();
    return {
      entries: [...(locations?.entries ?? []), ...(original?.entries ?? [])],
      truncated: !!(original?.truncated || locations?.truncated),
    };
  }

  async #list(path: string, locations: boolean) {
    const { file } = await this.#pin(path, true, locations);
    try {
      const entries = [];
      let scanned = 0;
      const dir = await opendir(pinned(file));
      for await (const item of dir) {
        if (++scanned > 1000) break;
        const name = item.name;
        if (!allowed(name) || (!item.isDirectory() && !item.isFile())) continue;
        const st = await lstat(`${pinned(file)}/${name}`, { bigint: true }).catch(() => null);
        if (!st || (!st.isDirectory() && !regular(st))) continue;
        entries.push({
          ...(locations ? { location: true } : {}),
          name,
          dir: st.isDirectory(),
          size: st.isDirectory() ? 0 : Number(st.size),
          modified: st.mtime.toISOString(),
        });
      }
      entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
      return { entries, truncated: scanned > 1000 };
    } catch {
      throw unavailable();
    } finally {
      await file.close();
    }
  }
}

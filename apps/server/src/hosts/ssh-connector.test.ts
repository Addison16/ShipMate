import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const available =
  process.platform === "linux" &&
  ["jq", "flock", "bash", "curl"].every((b) => spawnSync("which", [b]).status === 0);
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const runner = fileURLToPath(new URL("../../../../deploy/hosts/shipmate-host.sh", import.meta.url));

it.skipIf(!available)(
  "limits SSH jobs to monitored containers and selected, unchanged settings",
  () => {
    const home = mkdtempSync(join(tmpdir(), "shipmate-repair-"));
    try {
      const bind = join(home, "appdata", "demo");
      mkdirSync(bind, { recursive: true });
      const path = join(bind, "settings.json");
      const original =
        '{\n  "interval": 30,\n  "secret": "local only",\n  "big": 987654321012345678901\n}\n';
      writeFileSync(path, original);
      const config = join(home, "connector.json");
      const options = {
        token: "a".repeat(64),
        url: "https://example.test",
        platform: "docker",
        targets: ["demo"],
        images: [],
        diagnostics: false,
        changes: true,
        sshFiles: [{ target: "demo", file: "prefs", path, fields: ["interval"] }],
      };
      writeFileSync(config, JSON.stringify(options), { mode: 0o600 });
      const id = "b".repeat(64);
      writeFileSync(
        join(home, "docker"),
        `#!/bin/bash
if [[ $1 == version ]]; then echo "27.5.1"
elif [[ $2 == ls && $* != *--filter* ]];then printf 'demo\\nother\\n'
elif [[ $2 == inspect && $4 == *Mounts* ]];then printf '[{"Type":"bind","Source":"%s/appdata/demo"}]\\n' "$HOME"
elif [[ $2 == inspect ]];then echo "/demo ${id} exited none 1 1 false demo:1 {} -"
elif [[ $1 == start ]];then echo "$@" >>"$HOME/commands"
fi
`,
        { mode: 0o700 },
      );
      const policy = hash(JSON.stringify(options));
      const run = (kind: string, job?: object, cmd = "shipmate-repair") =>
        spawnSync("bash", [runner, config, "--ssh"], {
          cwd: home,
          encoding: "utf8",
          env: {
            ...process.env,
            HOME: home,
            PATH: `${home}:${process.env.PATH}`,
            SSH_ORIGINAL_COMMAND: cmd,
          },
          input: `${JSON.stringify({ kind, job, policy })}\n`,
          timeout: 10000,
        });
      const query = (kind: string, job?: object) => {
        const r = run(kind, job);
        expect(r.status, r.stderr).toBe(0);
        return JSON.parse(r.stdout).data;
      };
      expect(run("check", undefined, "bash").status).not.toBe(0);
      expect(query("check")).toBe("docker");
      expect(query("discover")).toEqual({ containers: ["demo", "other"] });
      expect(query("settings")).toEqual([
        { file: "prefs", field: "interval", target: "demo", value: 30, digest: hash(original) },
      ]);
      const change = {
        target: "demo",
        file: "prefs",
        field: "interval",
        value: 60,
        action: "configure",
      };
      const job = {
        policy,
        version: "27.5.1",
        platform: "docker",
        identity: id,
        state: "exited",
        expires: Date.now() + 90000,
        digest: hash(original),
        change,
      };
      expect(run("change", { ...job, change: { ...change, action: "launch" } }).status).not.toBe(0);
      for (const bad of [
        { field: "secret" },
        { value: "60" },
        { target: "other" },
        { file: "../settings.json" },
      ])
        expect(query("change", { ...job, change: { ...change, ...bad } })).toBe(false);
      for (const bad of [{ expires: 1 }, { identity: "c".repeat(64) }, { version: "27.5.2" }])
        expect(query("change", { ...job, ...bad })).toBe(false);
      expect(query("change", job)).toBe(true);
      expect(readFileSync(path, "utf8")).toBe(original.replace("30", "60"));
      const backup = readdirSync(home).find((n) => n.startsWith("before-demo."));
      expect(readFileSync(join(home, backup ?? ""), "utf8")).toBe(original);
      expect(query("change", job)).toBe(false);
      expect(query("change", { ...job, change: { action: "start", target: "demo" } })).toBe(true);
      expect(readFileSync(join(home, "commands"), "utf8")).toBe(`start ${id}\n`);
      rmSync(path);
      symlinkSync(join(home, backup ?? ""), path);
      expect(query("settings")).toEqual([]);
      expect(query("change", job)).toBe(false);
      writeFileSync(config, JSON.stringify({ ...options, changes: false }));
      expect(run("change", job).status).not.toBe(0);
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  },
  30000,
);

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
  "runs host checks and terminal jobs only with matching local consent",
  () => {
    const home = mkdtempSync(join(tmpdir(), "shipmate-host-ssh-"));
    const file = (f: string) => join(home, f);
    const cli = (name: string, body: string) =>
      writeFileSync(file(name), `#!/bin/bash\n${body}\n`, { mode: 0o700 });
    try {
      writeFileSync(
        file("connector"),
        readFileSync(runner, "utf8")
          .replaceAll("/etc/unraid-version", file("version"))
          .replaceAll("/var/local/emhttp/disks.ini", file("slots")),
      );
      writeFileSync(file("version"), 'version="7.2.3"\n');
      writeFileSync(
        file("slots"),
        '["disk2"]\ndevice="sdb"\nstatus="DISK_DSBL"\nid="secret-serial"\n',
      );
      cli("lsblk", "printf 'sdb disk 80000000\\nloop0 loop 10\\n'");
      cli(
        "docker",
        `if [[ $* == *--filter* ]];then exit 0;fi
      if [[ $2 == ls ]];then printf 'unselected exited Exited (0) 2 days ago\\nmedia running Up 5 hours (unhealthy)\\n';fi`,
      );
      cli(
        "smartctl",
        `[[ "$*" == "-n standby -a -j /dev/sdb" ]] || exit 1
      echo '{"serial_number":"secret-serial","smart_status":{"passed":false},"ata_smart_attributes":{"table":[{"id":197,"raw":{"value":4}}]}}'
      exit 8`,
      );
      let policy = "";
      const setup = (mode?: string, changes = true) => {
        const contents = JSON.stringify({
          token: "a".repeat(64),
          url: "https://example.test",
          platform: "unraid",
          targets: [],
          images: [],
          diagnostics: false,
          changes,
          sshHostMode: mode,
        });
        writeFileSync(file("config"), contents, { mode: 0o600 });
        policy = hash(contents);
      };
      const run = (kind: string, fields: object = {}) =>
        spawnSync(
          "bash",
          [file("connector"), file("config"), kind === "report" ? "--check" : "--ssh"],
          {
            encoding: "utf8",
            timeout: 5000,
            cwd: home,
            env: {
              HOME: home,
              SSH_ORIGINAL_COMMAND: "shipmate-repair",
              PATH: `${home}:/usr/bin:/bin`,
            },
            input: `${JSON.stringify({ kind, policy, ...fields })}\n`,
          },
        );
      const checked = (kind: string, fields: object = {}) => {
        const r = run(kind, fields);
        expect(r.status, r.stderr).toBe(0);
        expect(r.stdout).not.toContain("secret-serial");
        return JSON.parse(r.stdout).data;
      };
      const job = {
        platform: "unraid",
        version: "7.2.3",
        expires: Date.now() + 90000,
        command: "printf host-output",
      };
      setup();
      for (const kind of ["terminal", "script", "inventory", "smart", "disks", "overview"])
        expect(run(kind, { job }).status).not.toBe(0);
      setup("checks");
      expect(JSON.parse(run("report").stdout).sshHostMode).toBe("checks");
      const inventory = {
        items: [
          ["unselected", "exited", null],
          ["media", "running", "unhealthy"],
        ],
        truncated: false,
      };
      expect(checked("inventory")).toEqual(inventory);
      expect(checked("overview")).toEqual({
        inventory,
        disks: checked("disks"),
        smart: checked("smart", { device: "sdb" }),
      });
      expect(checked("disks")).toEqual([
        { device: "sdb", bytes: 80000000, slot: "disk2", status: "DISK_DSBL" },
      ]);
      expect(checked("smart", { device: "sdb" })).toEqual({
        device: "sdb",
        exitCode: 8,
        passed: false,
        pending: 4,
        available: true,
      });
      for (const device of ["sda", "../sdb", "/dev/sdb", "sdb;echo other"])
        expect(run("smart", { device }).status).not.toBe(0);
      writeFileSync(file("slots"), '["disk2"]\ndevice="sdb"\nstatus="DISK_OK"\n');
      expect(checked("overview").smart).toBeNull();
      cli("lsblk", "printf 'sdb disk 80000000\\nsdc disk 80000000\\n'");
      writeFileSync(
        file("slots"),
        '["disk2"]\ndevice="sdb"\nstatus="DISK_DSBL"\n["disk3"]\ndevice="sdc"\nstatus="DISK_INVALID"\n',
      );
      expect(checked("overview").smart).toBeNull();
      cli("lsblk", "exit 1");
      expect(checked("overview")).toEqual({ inventory, disks: null, smart: null });
      cli("docker", "exit 1");
      expect(checked("overview")).toEqual({ inventory: null, disks: null, smart: null });
      expect(run("terminal", { job }).status).not.toBe(0);
      expect(run("script", { job }).status).not.toBe(0);
      setup("terminal", false);
      expect(run("script", { job }).status).not.toBe(0);
      expect(run("terminal", { job }).status).not.toBe(0);
      setup("terminal");
      expect(JSON.parse(run("report").stdout).sshScripts).toBe(true);
      const script = {
        ...job,
        command:
          "#" +
          "x".repeat(9200) +
          '\nread -r first\nread -r second\nprintf "%s/%s" "$first" "$second"\n',
        stdin: "one\ntwo\n",
      };
      const response = checked("script", { job: script });
      expect(response.exitCode).toBe(0);
      expect(Buffer.from(response.output, "base64").toString()).toBe("one/two");
      expect(checked("script", { job: { ...job, command: "exit 8\n" } }).exitCode).toBe(8);
      expect(run("script", { job: script, policy: "d".repeat(64) }).status).not.toBe(0);
      for (const bad of [
        { expires: 1 },
        { version: "7.0.0" },
        { command: "x".repeat(16385) },
        { command: "echo ok\nif" },
        { command: "echo \r" },
        { stdin: "y".repeat(2049) },
        { stdin: "\u0000" },
      ]) {
        expect(run("script", { job: { ...script, ...bad } }).status).not.toBe(0);
      }
      for (const bad of [
        { expires: 1 },
        { version: "7.2.1" },
        { platform: "docker" },
        { command: "echo hidden\n" },
        { command: "a".repeat(513) },
      ])
        expect(run("terminal", { job: { ...job, ...bad } }).status).not.toBe(0);
      expect(run("terminal", { job, policy: "c".repeat(64) }).status).not.toBe(0);
      const output = checked("terminal", { job });
      expect(output.exitCode).toBe(0);
      expect(Buffer.from(output.output, "base64").toString()).toBe("host-output");
      expect(checked("terminal", { job: { ...job, command: "exit 7" } }).exitCode).toBe(7);
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  },
  30000,
);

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
      expect(query("discover")).toEqual({
        containers: ["demo", "other"],
        workloads: { configured: 1, canManage: false, logs: false },
      });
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

it.skipIf(!available)(
  "appends only verified names with local consent and picks them up without restarting the connector",
  () => {
    const home = mkdtempSync(join(tmpdir(), "shipmate-add-"));
    const file = (f: string) => join(home, f);
    const options = {
      token: "a".repeat(64),
      url: "https://example.test",
      platform: "docker",
      targets: ["original", "offline"],
      images: [],
      diagnostics: false,
      changes: true,
      logViewer: true,
      sshHostMode: "terminal",
    };
    const config = file("connector.json");
    const env = {
      ...process.env,
      HOME: home,
      PATH: `${home}:/usr/bin:/bin`,
      SSH_ORIGINAL_COMMAND: "shipmate-repair",
      RUNNER: runner,
    };
    const mock = (name: string, body: string) =>
      writeFileSync(file(name), `#!/bin/bash\n${body}\n`, { mode: 0o700 });
    const setup = (overrides: object = {}) => {
      const body = JSON.stringify({ ...options, ...overrides });
      writeFileSync(config, body, { mode: 0o600 });
      return hash(body);
    };
    try {
      mock(
        "docker",
        `if [[ $1 == version ]];then echo 27.5.1
elif [[ $2 == ls && $* != *--filter* ]];then printf 'original\\nNew_App-1\\n'
elif [[ $2 == inspect ]];then
  for name in "$@";do
    case "$name" in
      original|New_App-1) echo "/$name ${"f".repeat(64)} running none 0 0 false demo:1 {} -" ;;
    esac
  done
fi`,
      );
      const run = (policy: string, overrides: object = {}) => {
        const payload = {
          kind: "addWorkloads",
          policy,
          names: ["New_App-1"],
          expires: Date.now() + 30000,
          ...overrides,
        };
        return spawnSync("bash", [runner, config, "--ssh"], {
          cwd: home,
          env,
          encoding: "utf8",
          input: `${JSON.stringify(payload)}\n`,
          timeout: 5000,
        });
      };
      for (const local of [
        { sshHostMode: undefined },
        { sshHostMode: "checks" },
        { changes: false },
        { targets: Array.from({ length: 80 }, (_, i) => `app${i}`) },
      ]) {
        const current = setup(local);
        expect(run(current).status).not.toBe(0);
        expect(hash(readFileSync(config, "utf8"))).toBe(current);
      }
      const policy = setup();
      const discovery = run(policy, { kind: "discover" });
      expect(JSON.parse(discovery.stdout).data.workloads).toEqual({
        configured: 2,
        canManage: true,
        logs: true,
      });
      for (const invalid of [
        { policy: "0".repeat(64) },
        { expires: 1 },
        { names: [] },
        { names: ["original"] },
        { names: ["New_App-1", "unknown"] },
        { names: ["New_App-1", "New_App-1"] },
        { names: ["invalid name"] },
        { changes: false },
      ]) {
        expect(run(policy, invalid).status).not.toBe(0);
        expect(hash(readFileSync(config, "utf8"))).toBe(policy);
      }
      const ok = run(policy);
      expect(ok.status, ok.stderr).toBe(0);
      expect(JSON.parse(ok.stdout)).toEqual({ kind: "addWorkloads", policy, data: true });
      const updated = {
        ...options,
        targets: [...options.targets, "New_App-1"],
        sshWorkloadUpdate: policy,
      };
      expect(JSON.parse(readFileSync(config, "utf8"))).toEqual(updated);
      expect(run(policy).status).not.toBe(0);
      expect(readdirSync(home).some((n) => n.startsWith(".workloads."))).toBe(false);

      // Exercise the actual poll loop, editing between two heartbeats. A subsequent
      // manual change to a different field must still force a restart.
      setup();
      mock("sleep", "exit 0");
      mock(
        "curl",
        `if [[ ! -e "$HOME/first" ]];then
      cat >"$HOME/first"
      jq -c '{kind:"addWorkloads",policy:.report.policy,expires:(now*1000+30000),names:["New_App-1"]}' "$HOME/first" |
        bash "$RUNNER" "$HOME/connector.json" --ssh >"$HOME/result" || exit 1
    else
      cat >"$HOME/second"
      jq '.logViewer=false' "$HOME/connector.json" >"$HOME/next" && mv "$HOME/next" "$HOME/connector.json"
    fi
    echo '{"job":null}'`,
      );
      const loop = spawnSync("bash", [runner, config], {
        cwd: home,
        env,
        encoding: "utf8",
        timeout: 10000,
      });
      expect(loop.stderr).toContain("Configuration changed");
      expect(JSON.parse(readFileSync(file("first"), "utf8")).report.targets).toHaveLength(1);
      const report = JSON.parse(readFileSync(file("second"), "utf8")).report;
      expect(report.policy).not.toBe(policy);
      expect(report.targets).toContainEqual(
        expect.objectContaining({ name: "New_App-1", logs: true }),
      );
      expect(report.targets).toContainEqual(expect.objectContaining({ name: "original" }));
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  },
  30000,
);

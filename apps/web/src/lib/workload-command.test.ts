import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { keyCommand } from "./ssh-command.js";
import { workloadCommand, workloadEstimate, workloadNames } from "./workload-command.js";

const config = {
  platform: "docker",
  targets: ["one"],
  changes: false,
  images: [],
  token: "a".repeat(64),
  diagnostics: false,
  url: "http://127.0.0.1",
  disk: "/",
};
const contents = JSON.stringify(config);
const bind = (hash: string) =>
  createHash("sha256").update(`aabbaa11-1234-5678-1234-000000000000:${hash}`).digest("hex");
const host = {
  platform: "docker" as const,
  name: "tower",
  id: "aabbaa11-1234-5678-1234-000000000000",
  native: false,
  online: true,
  configurationCheck: bind(createHash("sha256").update(contents).digest("hex")),
};
it("accepts exact platform names and rejects shell syntax, invalid metadata and offline hosts", () => {
  for (const input of ["", "a;id", "a'b", "$(date)", "-a", "one, one", "vm:100"])
    expect(workloadCommand(host, input).command).toBeUndefined();
  for (const invalid of [
    { name: "a'bad" },
    { id: "'bad" },
    { configurationCheck: "'bad" },
    { online: false },
  ])
    expect(workloadCommand({ ...host, ...invalid }, "media").command).toBeUndefined();
  expect(workloadCommand({ ...host, platform: "proxmox" }, "ct:101, vm:102").command).toContain(
    '["ct:101","vm:102"]',
  );
  expect(workloadCommand({ ...host, platform: "truenas" }, "media-app").command).toContain(
    "media-app",
  );
  const local = { ...host, platform: "unraid" as const };
  expect(workloadCommand(local, "media").command).toContain(
    "/mnt/user/shipmate-admin/.shipmate-tower-aabbaa11",
  );
  const relay = { ...local, native: true };
  expect(workloadCommand(relay, "media").command).toContain("$HOME/.shipmate-tower-aabbaa11");
  expect(workloadCommand(relay, "media", true).command).toBeUndefined();
});

it("counts distinct additions against reported workloads and excludes separate launches", () => {
  const picked = workloadNames("one, two,\n three, two, ");
  expect(picked).toEqual(["one", "two", "three", "two"]);
  expect(
    workloadEstimate(
      [
        { name: "one", state: "running" },
        { name: "other", state: "exited" },
        { name: "sm-launched", state: "running", managed: true },
      ],
      picked,
    ),
  ).toEqual({ reported: 2, added: 2, total: 4 });
  const tooMany = Array.from({ length: 81 }, (_, i) => `test-${i}`).join(",");
  expect(workloadCommand(host, tooMany).error).toContain("81 names");
});

const available =
  process.platform === "linux" &&
  ["bash", "jq", "flock", "curl"].every((b) => spawnSync("which", [b]).status === 0);
it("keeps host terminal authority separate from standard updates and live checks", () => {
  const enabled = { ...host, connectorSha: "b".repeat(64) };
  const make = (mode: "terminal" | "checks" | "off") =>
    workloadCommand(enabled, "", false, false, true, undefined, mode).command;
  expect(make("checks")).toContain('.sshHostMode="checks"');
  expect(make("checks")).not.toContain("Type TERMINAL");
  expect(make("terminal")).toContain("Type TERMINAL");
  expect(make("terminal")).toContain("select(.changes==true)");
  expect(make("terminal")).not.toContain("Type add");
  const combined = workloadCommand(enabled, "", false, true, true, undefined, "terminal").command;
  expect(combined).toContain(".changes=true");
  expect(combined).toContain('.sshHostMode="terminal"');
  expect(combined).toContain("ALL configured workloads");
  expect(combined).not.toMatch(/Type allow|Type add/);
  for (const mode of ["checks", "off"] as const)
    expect(
      workloadCommand(enabled, "", false, true, true, undefined, mode).command,
    ).toBeUndefined();
  for (const invalid of [
    workloadCommand(enabled, "two", false, true, true, undefined, "terminal"),
    workloadCommand(enabled, "", true, true, true, undefined, "terminal"),
    workloadCommand(enabled, "", false, true, false, undefined, "terminal"),
    workloadCommand(enabled, "", false, true, true, null, "terminal"),
    workloadCommand(
      { ...enabled, platform: "unraid", native: true },
      "",
      false,
      true,
      true,
      undefined,
      "terminal",
    ),
    workloadCommand(
      { ...enabled, platform: "proxmox" },
      "",
      false,
      true,
      true,
      undefined,
      "terminal",
    ),
  ])
    expect(invalid.command).toBeUndefined();
  expect(make("off")).toContain("del(.sshHostMode)");
  expect(workloadCommand(enabled, "media", false, false, true).command).not.toContain(
    "sshHostMode",
  );
  expect(
    workloadCommand(enabled, "media", false, false, true, undefined, "terminal").command,
  ).toBeUndefined();
  if (available)
    for (const mode of ["terminal", "checks", "off"] as const)
      expect(spawnSync("bash", ["-n"], { input: make(mode) }).status).toBe(0);
});
it.skipIf(!available)(
  "sets approved actions and terminal mode after a single local confirmation, including host-only installs",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "shipmate-terminal-"));
    const file = (name: string) => join(dir, name);
    const digest = (text: string) => createHash("sha256").update(text).digest("hex");
    try {
      const runner = readFileSync(
        new URL("../../../../deploy/hosts/shipmate-host.sh", import.meta.url),
        "utf8",
      ).replaceAll("/etc/", file("etc/"));
      writeFileSync(file("curl"), `#!/bin/bash\ncp updated "\${!#}"\n`, { mode: 0o700 });
      writeFileSync(
        file("docker"),
        `#!/bin/bash
case "$1 $2" in
  "version --format") echo 28.0.1;;
  "container inspect") echo "/one ${"b".repeat(64)} running healthy 0 0 false";;
esac
`,
        { mode: 0o700 },
      );
      const run = (extra: object, answer: string, script = runner, stale = false) => {
        const current = { ...config, ...extra };
        const body = JSON.stringify(current);
        writeFileSync(file("shipmate-host.sh"), "# original", { mode: 0o600 });
        writeFileSync(file("connector.json"), body, { mode: 0o600 });
        writeFileSync(file("updated"), script);
        const result = workloadCommand(
          {
            ...host,
            configurationCheck: bind(digest(stale ? `${body} ` : body)),
            connectorSha: digest(script),
          },
          "",
          false,
          !current.changes,
          true,
          undefined,
          "terminal",
        );
        const run = spawnSync("bash", ["-c", result.command ?? "exit 2"], {
          input: `${dir}\n${answer}\n`,
          encoding: "utf8",
          timeout: 6000,
          env: { HOME: dir, PATH: `${dir}:/usr/bin:/bin` },
        });
        expect(`${result.command}${run.stdout}${run.stderr}`).not.toContain(config.token);
        expect(readdirSync(dir).some((name) => /^\.(targets|runner)\./.test(name))).toBe(false);
        const actual = readFileSync(file("connector.json"), "utf8");
        const installed = readFileSync(file("shipmate-host.sh"), "utf8");
        if (run.status === 0) {
          expect(JSON.parse(actual)).toEqual({
            ...current,
            changes: true,
            sshHostMode: "terminal",
          });
          expect(installed).toBe(script);
          expect(run.stdout.match(/Type TERMINAL/g)).toHaveLength(1);
          expect(run.stdout).not.toMatch(/Type allow|Type add/);
        } else {
          expect(actual).toBe(body);
          expect(installed).toBe("# original");
        }
        return run;
      };
      for (const input of [
        {},
        { sshHostMode: "terminal" },
        { targets: [] },
        { changes: true, sshHostMode: "checks" },
      ]) {
        const success = run(input, "TERMINAL");
        expect(success.status, success.stderr).toBe(0);
      }
      for (const wrong of ["add", "allow", "no", ""]) {
        const result = run({}, wrong);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("Cancelled");
      }
      for (const dormant of [
        { images: ["nginx:1.27"] },
        { autoRestart: ["one"] },
        { diagnostics: true },
        { sshFiles: [{ file: "cfg" }] },
      ]) {
        const blocked = run(dormant, "TERMINAL");
        expect(blocked.status).toBe(1);
        expect(blocked.stdout).not.toContain("Type TERMINAL");
      }
      expect(run({}, "TERMINAL", runner, true).status).toBe(1);
      const incomplete = run(
        {},
        "TERMINAL",
        `echo '{"targets":[{"name":"one"}],"changes":false,"sshHostMode":"terminal"}'`,
      );
      expect(incomplete.status).toBe(1);
      expect(incomplete.stdout).not.toContain("Type TERMINAL");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  15000,
);

it.skipIf(!available)(
  "adds only checked names, preserves private settings and restarts the wizard runner once",
  () => {
    const home = mkdtempSync(join(tmpdir(), "shipmate-add-"));
    const dir = join(home, ".shipmate-tower-aabbaa11");
    const file = (name: string) => join(dir, name);
    try {
      mkdirSync(dir, { mode: 0o700 });
      writeFileSync(file("connector.json"), contents, { mode: 0o400 });
      const source = readFileSync(
        new URL("../../../../deploy/hosts/shipmate-host.sh", import.meta.url),
        "utf8",
      );
      writeFileSync(file("shipmate-host.sh"), source.replaceAll("/etc/", file("etc/")), {
        mode: 0o600,
      });
      writeFileSync(
        file("docker"),
        `#!/bin/bash
case "$1 $2" in
 "version --format") echo 28.0.1;;
 "container inspect") shift 4; for n; do [[ $n == one || $n == two || $n == test-* ]] && echo "/$n ${"b".repeat(64)} running healthy 0 0 false"; done;;
esac
`,
        { mode: 0o700 },
      );
      writeFileSync(file("connector.lock"), "", { mode: 0o600 });
      writeFileSync(file("start.sh"), "echo launched >> started\nsleep 2\n", { mode: 0o600 });
      const run = (
        names: string,
        input: string,
        policy = host.configurationCheck,
        base = home,
        changes = false,
        connectorSha?: string,
        logs = true,
      ) => {
        const { command } = workloadCommand(
          { ...host, configurationCheck: policy, connectorSha },
          names,
          logs,
          changes,
          !!connectorSha,
        );
        const result = spawnSync("bash", ["-c", command ?? "exit 2"], {
          input,
          encoding: "utf8",
          timeout: 6000,
          env: { HOME: base, PATH: `${dir}:/usr/bin:/bin` },
        });
        expect(`${command}${result.stdout}${result.stderr}`).not.toContain(config.token);
        expect(readdirSync(dir).some((f) => /^\.(targets|runner)\./.test(f))).toBe(false);
        return result;
      };
      expect(run("two", "add\n", "b".repeat(64)).status).toBe(1);
      const missing = run("two,missing,absent", "add\n");
      expect(missing.status).toBe(1);
      expect(missing.stderr).toContain("did not report: missing, absent");
      expect(missing.stderr).not.toContain("On-demand logs");
      expect(missing.stdout).not.toContain("Type add");
      const names = Array.from({ length: 80 }, (_, i) => `test-${i}`);
      const over = run(names.join(","), "add\n");
      expect(over.status).toBe(1);
      expect(over.stderr).toContain("81 workloads including existing entries. Remove 1");
      const full = run(names.slice(1).join(","), "no\n");
      expect(full.stdout).toContain("Checking 80 workloads");
      expect(full.stdout).toContain("Type add");
      expect(full.stderr).toContain("Cancelled");
      expect(run("two", "no\n").status).toBe(1);
      expect(readFileSync(file("connector.json"), "utf8")).toBe(contents);
      const next = `${readFileSync(file("shipmate-host.sh"), "utf8")}\n# Updated connector\n`;
      writeFileSync(file("updated"), next);
      writeFileSync(
        file("curl"),
        `#!/bin/bash\n[[ "$*" == *"/api/host-connector/setup.sh?file=host"* ]] || exit 3\ncp updated "\${!#}"\n`,
        { mode: 0o700 },
      );
      const checkReport = (script: string, logs = true) => {
        writeFileSync(file("updated"), script);
        return run(
          "two",
          "add\n",
          host.configurationCheck,
          home,
          false,
          createHash("sha256").update(script).digest("hex"),
          logs,
        );
      };
      const partial = checkReport(`echo '{"targets":[{"name":"two"}]}'`, false);
      expect(partial.status).toBe(1);
      expect(partial.stderr).toContain("did not report: one.");
      expect(partial.stderr).not.toContain("On-demand logs");
      const noLogs = checkReport(`echo '{"targets":[{"name":"one","logs":true},{"name":"two"}]}'`);
      expect(noLogs.status).toBe(1);
      expect(noLogs.stderr).toContain("On-demand logs unavailable for: two.");
      const good = `echo '{"targets":[{"name":"one","logs":true},{"name":"two","logs":true}]}'`;
      for (const bad of ["exit 0", "echo '{}'", `${good}\n${good}`, `${good}\nexit 1`]) {
        const failed = checkReport(bad);
        expect(failed.status).toBe(1);
        expect(failed.stderr).toContain("local connector check failed");
        expect(failed.stdout).not.toContain("Type add");
      }
      expect(readFileSync(file("connector.json"), "utf8")).toBe(contents);
      expect(existsSync(file("started"))).toBe(false);
      writeFileSync(file("updated"), next);
      expect(
        run("two", "add\n", host.configurationCheck, home, false, "d".repeat(64)).status,
      ).not.toBe(0);
      expect(readFileSync(file("shipmate-host.sh"), "utf8")).not.toContain("# Updated connector");
      const result = run(
        "one, two",
        "add\n",
        host.configurationCheck,
        home,
        false,
        createHash("sha256").update(next).digest("hex"),
      );
      expect(readFileSync(file("shipmate-host.sh"), "utf8")).toBe(next);
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(readFileSync(file("connector.json"), "utf8"))).toEqual({
        ...config,
        targets: ["one", "two"],
        logViewer: true,
      });
      expect(statSync(file("connector.json")).mode & 0o777).toBe(0o400);
      expect(readFileSync(file("started"), "utf8")).toBe("launched\n");
      expect(run("two", "add\n").status).toBe(1);
      const custom = join(home, "custom");
      const alias = join(home, "alias");
      symlinkSync(dir, alias);
      const hash = bind(
        createHash("sha256")
          .update(readFileSync(file("connector.json")))
          .digest("hex"),
      );
      expect(run("two", `${alias}\nadd\n`, hash, custom).status).toBe(1);
      expect(run("", `${dir}\nno\n`, hash, custom, true).status).toBe(1);
      expect(JSON.parse(readFileSync(file("connector.json"), "utf8")).changes).toBe(false);
      const manual = run("two", `${dir}\nadd\n`, hash, custom);
      expect(manual.status, manual.stderr).toBe(0);
      expect(manual.stdout).toContain("original service runner");
      const approved = run("", `${dir}\nallow\nadd\n`, hash, custom, true);
      expect(approved.status, approved.stderr).toBe(0);
      expect(JSON.parse(readFileSync(file("connector.json"), "utf8")).changes).toBe(true);
      expect(readFileSync(file("started"), "utf8")).toBe("launched\n");
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  },
  14000,
);

it("copies one complete Bash line with a visible end marker for both SSH setups", () => {
  const ssh = { enabled: false, publicKey: `ssh-ed25519 ${"A".repeat(68)}` };
  for (const platform of ["unraid", "docker"] as const) {
    const script = keyCommand({ ...host, platform, ssh }) ?? "";
    expect(script).not.toMatch(/[\r\n]/);
    expect(script.endsWith(") # END SHIPMATE SSH")).toBe(true);
    if (process.platform !== "linux") continue;
    const parse = (input: string) => spawnSync("bash", ["-n"], { input }).status;
    expect(parse(script)).toBe(0);
    expect(parse(script.slice(0, script.lastIndexOf(")")))).not.toBe(0);
  }
});

it("limits SSH setup to a restricted, pairing-specific line and validates every file input", () => {
  const ssh = { enabled: false, publicKey: `ssh-ed25519 ${"A".repeat(68)}` };
  expect(keyCommand({ ...host, ssh: { ...ssh, publicKey: `${ssh.publicKey}'` } })).toBeUndefined();
  expect(keyCommand({ ...host, ssh, native: true })).toBeUndefined();
  const rule = {
    file: "prefs",
    path: "/srv/demo/config.json",
    target: "demo",
    fields: ["interval"],
  };
  for (const bad of [
    { file: "../other" },
    { path: "/etc/passwd" },
    { target: "x'h" },
    { fields: ["token"] },
    { fields: ["$(echo)"] },
  ]) {
    expect(
      workloadCommand(host, "", false, false, false, { ...rule, ...bad }).command,
    ).toBeUndefined();
  }
  expect(workloadCommand(host, "", false, false, false, rule).command).toContain("sshFiles");
  expect(workloadCommand(host, "", false, false, false, null).command).toContain(".sshFiles=[]");
  const command = keyCommand({ ...host, ssh });
  expect(command).toContain("restrict,command=");
  if (process.platform !== "linux") return;
  const home = mkdtempSync(join(tmpdir(), "shipmate-key-"));
  try {
    const dir = join(home, ".shipmate-tower-aabbaa11");
    mkdirSync(dir, { mode: 0o700 });
    writeFileSync(join(dir, "connector.json"), contents, { mode: 0o600 });
    writeFileSync(join(dir, "shipmate-host.sh"), "ssh_request() { true; }", { mode: 0o600 });
    writeFileSync(join(home, "host.pub"), "ssh-ed25519 test-public-key");
    const script = command?.replaceAll("/etc/ssh/ssh_host_ed25519_key.pub", join(home, "host.pub"));
    const run = (answer: string) =>
      spawnSync("bash", ["-c", script ?? "exit 2"], {
        encoding: "utf8",
        input: `${answer}\n`,
        env: { ...process.env, HOME: home },
      });
    expect(run("no").status).not.toBe(0);
    expect(existsSync(join(home, ".ssh", "authorized_keys"))).toBe(false);
    const first = run("allow");
    expect(first.status).toBe(0);
    expect(first.stdout).toContain("Type allow");
    expect(first.stdout.trimEnd().endsWith("ssh-ed25519 test-public-key")).toBe(true);
    const repeat = run("");
    expect(repeat.status).toBe(0);
    expect(repeat.stdout).not.toContain("Type allow");
    expect(repeat.stdout).toContain("already installed");
    expect(readFileSync(join(home, ".ssh", "authorized_keys"), "utf8").trim()).toBe(
      `restrict,command="/bin/bash ${dir}/shipmate-host.sh ${dir}/connector.json --ssh" ${ssh.publicKey} shipmate-${host.id}`,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

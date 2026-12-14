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
import { workloadCommand } from "./workload-command.js";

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

const available =
  process.platform === "linux" &&
  ["bash", "jq", "flock", "curl"].every((b) => spawnSync("which", [b]).status === 0);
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
 "container inspect") shift 4; for n; do [[ $n == one || $n == two ]] && echo "/$n ${"b".repeat(64)} running healthy 0 0 false"; done;;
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
      ) => {
        const { command } = workloadCommand(
          { ...host, configurationCheck: policy, connectorSha },
          names,
          true,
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
        expect(readdirSync(dir).some((f) => f.startsWith(".targets."))).toBe(false);
        return result;
      };
      expect(run("two", "add\n", "b".repeat(64)).status).toBe(1);
      expect(run("missing", "add\n").status).toBe(1);
      expect(run("two", "no\n").status).toBe(1);
      expect(readFileSync(file("connector.json"), "utf8")).toBe(contents);
      const next = `${readFileSync(file("shipmate-host.sh"), "utf8")}\n# Updated connector\n`;
      writeFileSync(file("updated"), next);
      writeFileSync(
        file("curl"),
        `#!/bin/bash\n[[ "$*" == *"/api/host-connector/setup.sh?file=host"* ]] || exit 3\ncp updated "\${!#}"\n`,
        { mode: 0o700 },
      );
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

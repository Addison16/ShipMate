import { spawnSync } from "node:child_process";
import {
  chmodSync,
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
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const cli = readFileSync(
  new URL("../../../../deploy/hosts/shipmate-host.sh", import.meta.url),
  "utf8",
);
const snippet = cli.split("# BEGIN RECOVERY")[1]?.split("# END RECOVERY")[0];
const supported =
  process.platform === "linux" &&
  ["bash", "jq", "flock"].every((bin) => spawnSync("which", [bin]).status === 0);
const old = "a".repeat(64),
  fresh = "b".repeat(64),
  latest = "c".repeat(64);
const name = "sm-web",
  label = "abc123";
function initial() {
  return {
    Id: old,
    Name: `/${name}`,
    State: { Status: "running" },
    Config: {
      Image: "example/web:1",
      Labels: { "io.shipmate.managed": label },
      Env: ["DB_KEY=private-test"],
    },
    Mounts: [] as string[],
    HostConfig: {
      Privileged: false,
      AutoRemove: false,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges"],
      Memory: 536870912,
      NanoCpus: 1000000000,
      PidsLimit: 256,
      NetworkMode: "bridge",
      RestartPolicy: { Name: "no" },
      PortBindings: { "8000/tcp": [{ HostIp: "127.0.0.1", HostPort: "8888" }] },
    },
  };
}

// The fixture keeps one inspect response per ID. It refuses unexpected CLI commands and never talks to a daemon.
const fakeDocker = `#!/bin/bash
set -eu
echo "$*" >> events
edit() { jq "$@" "$id" > temp && mv temp "$id"; }
case "$1" in
  container) [[ $2 == inspect ]]; jq -sc . "$3" ;;
  start|stop|restart)
    id=$2
    if [[ ($1 == start || $1 == stop) && $id == "$FAIL_START" ]]; then exit 1; fi
    status=running
    if [[ $1 == stop ]]; then status=exited; fi
    edit --arg s "$status" '.State.Status=$s' ;;
  rename) id=$2; edit --arg n "/$3" '.Name=$n' ;;
  create)
    [[ $3 == --name && $7 == --label ]]
    parent=\${8#*=}; img=\${!#}; id="$NEW_ID"
    jq --arg new "$id" --arg n "/$4" --arg img "$img" '
      .Config.Labels["io.shipmate.previous"]=.Id | .Id=$new | .Name=$n | .Config.Image=$img | .State.Status="created"' "$parent" > "$id"
    echo "$id" ;;
  *) exit 1 ;;
esac`;

describe.skipIf(!supported)("Docker local recovery", () => {
  let dir = "",
    snapshots = "",
    config = "";
  const file = (f: string) => join(dir, f);
  const instance = (id: string) => JSON.parse(readFileSync(file(id), "utf8"));
  const events = () => readFileSync(file("events"), "utf8");
  const write = (container: ReturnType<typeof initial>) =>
    writeFileSync(file(old), JSON.stringify(container));
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "shipmate-recovery-"));
    snapshots = mkdtempSync(file("private-"));
    config = file("config");
    writeFileSync(
      config,
      JSON.stringify({
        backupDir: snapshots,
        images: ["example/web:1", "example/web:2", "example/web:3", "other/web:4"],
      }),
    );
    writeFileSync(file("events"), "");
    writeFileSync(file("docker"), fakeDocker, { mode: 0o700 });
    write(initial());
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  function run(command: string, job: unknown = {}, failStart = "", next = fresh) {
    const test = spawnSync(
      "bash",
      [
        "-c",
        `
      set -uo pipefail
      umask 077
      hash_text() { sha256sum | cut -d ' ' -f 1; }
      fail() { echo "$*" >&2; exit 1; }
      sleep() { :; }
      config=config
      owner_label=io.shipmate.managed=${label}
      signature=$(hash_text <"$config")
      policy=$(jq -c '{images}' "$config")
      platform=unraid
      ${snippet}
      recovery_init
      ${command}
    `,
      ],
      {
        cwd: dir,
        encoding: "utf8",
        env: {
          PATH: `${dir}:/usr/bin:/bin`,
          JOB: JSON.stringify(job),
          FAIL_START: failStart,
          NEW_ID: next,
        },
        timeout: 10000,
      },
    );
    expect(test.error).toBeUndefined();
    expect(test.stdout + test.stderr + events()).not.toContain("private-test");
    return test;
  }
  const change = (
    action: string,
    identity = old,
    state = "running",
    image = "example/web:2",
    recovery: object = {},
    failStart = "",
    next = fresh,
  ) =>
    run(
      'docker_change "$JOB"',
      {
        change: { action, target: name, image },
        state,
        identity,
        expires: Date.now() + 60000,
        ...recovery,
      },
      failStart,
      next,
    );
  const read = (id: string, state = "running") =>
    JSON.parse(run(`docker_recovery ${name} ${id} ${state}`).stdout);
  it("refuses links and insecure directories before any action", () => {
    chmodSync(snapshots, 0o755);
    expect(change("stop").status).toBe(1);
    chmodSync(snapshots, 0o700);
    symlinkSync(snapshots, file("redirect"));
    writeFileSync(config, JSON.stringify({ backupDir: file("redirect") }));
    expect(change("stop").status).toBe(1);
    expect(events()).toBe("");
  });
  it("writes a private snapshot, pins its exact inverse, and consumes that inverse", () => {
    expect(change("stop").status).toBe(0);
    const snapshot = readdirSync(snapshots).find((s) => s.endsWith(".inspect.json"));
    expect(snapshot).toBeTruthy();
    const path = join(snapshots, snapshot ?? "missing");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(initial());
    const recovery = read(old, "exited");
    expect(recovery).toMatchObject({
      rollback: "start",
      recoveryId: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(read(fresh, "exited")).toEqual({});
    expect(change("rollback", old, "exited", "", { ...recovery, recoveryId: latest }).status).toBe(
      1,
    );
    expect(change("rollback", old, "exited", "", recovery).status).toBe(0);
    expect(instance(old).State.Status).toBe("running");
    expect(read(old)).toEqual({});
    expect(change("rollback", old, "exited", "", recovery).status).toBe(1);
  });
  it("rejects unlisted or different repository images, stale identities, mounts and unsafe ports", () => {
    for (const image of ["example/web:4", "other/web:4", "example/web:1"])
      expect(change("update", old, "running", image).status).toBe(1);
    const item = initial();
    item.Id = latest;
    write(item);
    expect(change("update").status).toBe(1);
    item.Id = old;
    item.Config.Labels["io.shipmate.managed"] = "another-pairing";
    write(item);
    expect(change("update").status).toBe(1);
    item.Config.Labels["io.shipmate.managed"] = label;
    item.HostConfig.Privileged = true;
    write(item);
    expect(change("update").status).toBe(1);
    item.HostConfig.Privileged = false;
    item.Mounts.push("/data");
    write(item);
    expect(change("update").status).toBe(1);
    item.Mounts = [];
    item.HostConfig.PortBindings["8000/tcp"] = [{ HostIp: "0.0.0.0", HostPort: "8888" }];
    write(item);
    expect(change("update").status).toBe(1);
    expect(events()).not.toMatch(/^(create|stop|start|rename) /m);
  });
  it("requires an unexpired job and rechecks the actual exit before a pre-authorized restart", () => {
    const item = initial();
    const fault = { finishedAt: "2026-10-01T00:01:02Z", exitCode: 3, automatic: true };
    Object.assign(item.State, {
      Status: "exited",
      FinishedAt: fault.finishedAt,
      ExitCode: fault.exitCode,
      OOMKilled: false,
    });
    write(item);
    expect(change("start", old, "exited", "", { ...fault, expires: 1 }).status).toBe(1);
    expect(change("start", old, "exited", "", { ...fault, exitCode: 2 }).status).toBe(1);
    expect(events()).not.toMatch(/^start /m);
    expect(change("start", old, "exited", "", fault).status).toBe(0);
    expect(read(old).rollback).toBe("stop");
  });
  it("leaves the live revision untouched if the retained object was renamed out-of-band", () => {
    expect(change("update").status).toBe(0);
    const recovery = read(fresh);
    const retained = instance(old);
    retained.Name = "/repurposed";
    write(retained);
    expect(change("rollback", fresh, "running", "", recovery).status).toBe(1);
    expect(instance(fresh).State.Status).toBe("running");
    expect(events()).not.toContain(`stop ${fresh}`);
  });
  it("preserves port and security limits, then restores the immediate predecessor by ID without deleting either", () => {
    expect(change("update").status).toBe(0);
    expect(events()).toContain("--cap-drop=ALL --security-opt=no-new-privileges");
    expect(events()).toContain("-p 127.0.0.1:8888:8000 example/web:2");
    expect(instance(old).Name).toMatch(/^\/shipmate-held-/);
    expect(instance(fresh).Name).toBe(`/${name}`);
    const first = read(fresh);
    expect(first.rollback).toBe("update");
    expect(change("update", fresh, "running", "example/web:3", {}, "", latest).status).toBe(0);
    expect(change("rollback", latest, "running", "", first).status).toBe(1);
    const second = read(latest);
    expect(change("rollback", latest, "running", "", second).status).toBe(0);
    expect(instance(fresh)).toMatchObject({ Name: `/${name}`, State: { Status: "running" } });
    expect(instance(latest).State.Status).toBe("exited");
    expect(instance(old).State.Status).toBe("exited");
    expect(read(fresh)).toEqual({});
    expect(events()).not.toMatch(/^(rm|remove) /m);
  });
  it("automatically restores the running original if the replacement fails its initial start", () => {
    expect(change("update", old, "running", "example/web:2", {}, fresh).status).toBe(1);
    expect(events()).toContain(`start ${fresh}`);
    expect(instance(old)).toEqual(initial());
    expect(instance(fresh).Name).toMatch(/^\/shipmate-ready-/);
    expect(read(old)).toEqual({});
  });
  it("waits for Docker's default health interval while bounding a stuck startup", () => {
    const wait = (readyAt: number) =>
      run(`
        elapsed=0
        sleep() { elapsed=$((elapsed+$1)); }
        capture_config() {
          if ((elapsed>=${readyAt})); then echo '{"State":{"Health":{"Status":"healthy"}}}';
          else echo '{"State":{"Health":{"Status":"starting"}}}'; fi
        }
        revision_ready ignored ignored
      `);
    expect(wait(32).status).toBe(0);
    expect(wait(120).status).toBe(1);
  });
});

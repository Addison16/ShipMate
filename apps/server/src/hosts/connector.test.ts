import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { Poll, type Report } from "./policy.js";

const available =
  process.platform === "linux" &&
  ["bash", "jq", "curl"].every((bin) => spawnSync("which", [bin]).status === 0);
const key = "1".repeat(64);
const label = createHash("sha256").update(`container:${key}`).digest("hex").slice(0, 24);
const identity = "c".repeat(64);
const script = readFileSync(
  new URL("../../../../deploy/hosts/shipmate-host.sh", import.meta.url),
  "utf8",
);

describe.skipIf(!available)("outbound connector with simulated platform CLIs", () => {
  it("batches read-only work and limits discovery and reports to the intended data", () => {
    const dir = mkdtempSync(join(tmpdir(), "shipmate-batch-"));
    const file = (name: string) => join(dir, name);
    const fake = (name: string, src: string) =>
      writeFileSync(
        file(name),
        `#!/bin/bash
echo "${name} $1 $2" >> "$TRACE"
${src}`,
        { mode: 0o700 },
      );
    const read = (platform: string, targets: string[], mode = "--check") => {
      writeFileSync(file("trace"), "");
      writeFileSync(
        file("config"),
        JSON.stringify({
          platform,
          targets,
          token: key,
          url: "http://127.0.0.1",
          changes: false,
          diagnostics: false,
          images: [],
        }),
        { mode: 0o600 },
      );
      const res = spawnSync("bash", [file("connector"), file("config"), mode], {
        env: { PATH: `${dir}:/usr/bin:/bin`, TRACE: file("trace") },
        encoding: "utf8",
        timeout: 6000,
      });
      expect(res.status, res.stderr).toBe(0);
      expect(res.stdout).not.toContain("private-test");
      return JSON.parse(res.stdout);
    };
    const trace = () => readFileSync(file("trace"), "utf8").trim().split("\n");
    try {
      writeFileSync(file("connector"), script.replaceAll("/etc/", file("etc/")));
      fake(
        "docker",
        `case "$1 $2" in
        "version --format") echo 28.0.1;;
        "container ls") exit 0;;
        "container inspect")
          shift 4
          for n; do
            case "$n" in missing) continue;; deadbeef) n=private-test;; esac
            echo "/$n ${identity} running healthy 0 0 false prom/prometheus:latest {} 0001-01-01T00:00:00Z" '"v3.5.0"'
          done
          exit 1;;
      esac`,
      );
      const names = Array.from({ length: 77 }, (_, i) => `web-${i}`);
      const report = read("docker", [...names, "missing", "deadbeef", "last"]);
      expect(report.targets[0]).toMatchObject({ imageVersion: "3.5.0" });
      expect(report.targets.map((w: { name: string }) => w.name)).toEqual(
        [...names, "last"].sort(),
      );
      expect(trace()).toEqual([
        "docker version --format",
        "docker container ls",
        "docker container inspect",
      ]);
      fake(
        "qm",
        `[[ "$1" == list ]] || exit 1
        echo 'VMID NAME STATUS MEM(MiB) BOOTDISK(GiB) PID'
        echo '  101 photo-vm running 2048 32 102'
        echo '  102 another stopped 1024 16 0'`,
      );
      fake(
        "pct",
        `[[ "$1" == list ]] || exit 1
        echo 'VMID Status Lock Name'
        echo '100 stopped backup guest-locked'
        echo '104 running        my-ct'`,
      );
      fake("pveversion", "echo pve-manager/9.0.3/abc");
      expect(read("proxmox", [], "--discover")).toEqual({
        containers: ["ct:100", "ct:104", "vm:101", "vm:102"],
        labels: {
          "ct:100": "guest-locked",
          "ct:104": "my-ct",
          "vm:101": "photo-vm",
          "vm:102": "another",
        },
      });
      const guests = read("proxmox", ["vm:101", "ct:100"]);
      expect(guests.targets).toHaveLength(2);
      expect(guests.targets).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "vm:101", state: "running" }),
          expect.objectContaining({ name: "ct:100", state: "stopped" }),
        ]),
      );
      expect(JSON.stringify(guests)).not.toMatch(/guest-locked|photo-vm|another|my-ct|commands/);
      expect(trace().map((cmd) => cmd.trim())).toEqual(["pveversion", "qm list", "pct list"]);
      fake(
        "midclt",
        `case "$2" in
        system.version) echo TrueNAS-SCALE-25.10.1;;
        app.query) echo '[{"id":"media","state":"RUNNING","version":"1","config":"private-test"},{"id":"other","state":"STOPPED","version":"1"}]';;
      esac`,
      );
      expect(read("truenas", [], "--discover")).toEqual({ containers: ["media", "other"] });
      expect(read("truenas", []).targets).toEqual([]);
      expect(trace()).toEqual(["midclt call system.version"]);
      const apps = read("truenas", ["media"]);
      expect(apps.targets).toEqual([
        {
          name: "media",
          state: "RUNNING",
          identity: createHash("sha256")
            .update('{"id":"media","state":"RUNNING","version":"1"}\n')
            .digest("hex"),
        },
      ]);
      expect(trace()).toEqual(["midclt call system.version", "midclt call app.query"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);

  for (const [platform, target, action, expected] of [
    ["docker", "media", "restart", `restart ${identity}`],
    ["unraid", "media", "stop", `stop ${identity}`],
    ["unraid", "server", "diagnostics", "diagnostics"],
    ["docker", "sm-preview", "launch", "--name sm-preview --label io.shipmate.managed="],
    ["proxmox", "ct:100", "shutdown", "shutdown 100"],
    ["proxmox", "vm:101", "start", "start 101"],
    ["truenas", "media", "redeploy", "call -j app.redeploy media"],
    ["docker", "media", "remove", ""],
    ["docker", "media", "logs", `logs --timestamps --tail 80 -- ${identity}`],
    ["docker", "media", "logs-disabled", ""],
    ["docker", "media", "logs-replaced", ""],
    ["docker", "media", "restart-disabled", ""],
    ["docker", "media", "restart-replaced", ""],
    ["docker", "media", "restart-expired", ""],
    ["unraid", "server", "diagnostics-disabled", ""],
    ["docker", "sm-preview", "launch-unlisted", ""],
  ] as const) {
    it(`${platform} ${target} ${action}`, async () => {
      const dir = mkdtempSync(join(tmpdir(), "shipmate-host-"));
      const file = (name: string) => join(dir, name);
      const events: string[] = [];
      const reports: Report[] = [];
      const server = createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        const payload = JSON.parse(Buffer.concat(chunks).toString());
        if (
          req.headers.authorization !== `Bearer ${key}` ||
          req.url !== "/api/host-connector/poll" ||
          !Poll.safeParse(payload).success ||
          reports.length >= 2
        ) {
          res.writeHead(400).end();
          return;
        }
        const { report, result, logResult } = Poll.parse(payload);
        reports.push(report);
        if (action.startsWith("logs")) {
          if (logResult) {
            events.push(logResult.ok ? "ok" : "rejected", logResult.text);
            res.end('{"job":null}');
          } else
            res.end(
              JSON.stringify({
                job: null,
                logRequest: {
                  id: "38087133-2095-405e-921b-05fa3ff307fe",
                  expires: Date.now() + 60000,
                  target,
                  policy: report.policy,
                  identity: action === "logs-replaced" ? "d".repeat(64) : identity,
                },
              }),
            );
          return;
        }
        if (result) {
          events.push(result.ok ? "ok" : "rejected");
          res.end('{"job":null}');
          return;
        }
        const match = report.targets.find((t) => t.name === target);
        res.end(
          JSON.stringify({
            job: {
              id: "38087133-2095-405e-921b-05fa3ff307fe",
              expires: Date.now() + (action === "restart-expired" ? -1000 : 60000),
              platform,
              version: report.version,
              policy: report.policy,
              identity:
                action === "restart-replaced"
                  ? "a".repeat(64)
                  : (match?.identity ?? (target === "server" ? "server" : "new")),
              state: match?.state,
              change: {
                target,
                action: action.split("-")[0],
                image: action === "launch-unlisted" ? "other:1" : "nginx:1.27",
                hostPort: 8080,
                containerPort: 80,
              },
            },
          }),
        );
      });
      try {
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        writeFileSync(
          file("config"),
          JSON.stringify({
            url,
            token: key,
            platform,
            changes: action !== "restart-disabled" && !action.startsWith("logs"),
            logViewer: action === "logs" || action === "logs-replaced",
            targets: target === "server" ? [] : [target.startsWith("sm-") ? "media" : target],
            diagnostics: action !== "diagnostics-disabled",
            images: ["nginx:1.27"],
          }),
          { mode: 0o600 },
        );
        writeFileSync(file("version"), 'version="7.2.3"\n');
        writeFileSync(
          file("var.ini"),
          'mdState="STARTED"\nmdNumDisabled="0"\nmdNumMissing="1"\nmdNumInvalid="0"\nprivate="omit-me"\n',
        );
        writeFileSync(
          file("connector"),
          script
            .replaceAll("/var/local/emhttp/var.ini", file("var.ini"))
            .replaceAll(
              "/etc/unraid-version",
              platform === "unraid" ? file("version") : file("missing"),
            ),
        );
        writeFileSync(file("events"), "");
        const fake = (name: string, content: string) =>
          writeFileSync(file(name), `#!/bin/bash\n${content}`, { mode: 0o700 });
        fake(
          "docker",
          `case "$1 $2" in
          "version --format") echo 28.0.1;;
          "logs --timestamps") echo "$*" >> "$EVENTS"; echo "app ready"; echo "password=hidden"; echo "a warning" >&2;;
          "container ls")
            if [[ -s "$EVENTS" && "$*" == *"label=io.shipmate.managed=${label}"* ]]; then
              echo 'sm-preview ${identity}'
              echo 'sm-swapped ${"d".repeat(64)}'
            fi;;
          "container inspect") shift 4; for n; do echo "/$n ${identity} running healthy 2 0 false"; done;;
          *) echo "$*" >> "$EVENTS";;
        esac`,
        );
        fake("diagnostics", 'echo diagnostics >> "$EVENTS"');
        fake("pveversion", "echo pve-manager/9.0.3/abc");
        for (const cmd of ["qm", "pct"])
          fake(
            cmd,
            `case "$1" in
          status) echo 'status: running';;
          config) echo fixed;;
          help) exit 0;;
          *) echo "$*" >> "$EVENTS";;
        esac`,
          );
        fake(
          "midclt",
          `case "$2" in
          system.version) echo 'TrueNAS-25.10.1';;
          app.query) echo '[{"id":"media","state":"RUNNING","version":"1"}]';;
          *) echo "$*" >> "$EVENTS";;
        esac`,
        );
        await promisify(execFile)("bash", [file("connector"), file("config"), "--once"], {
          env: { PATH: `${dir}:/usr/bin:/bin`, EVENTS: file("events") },
          timeout: 10000,
        });
        const commands = readFileSync(file("events"), "utf8").trim();
        expect(reports).toHaveLength(2);
        if (platform === "unraid") {
          expect(reports[0]?.array).toEqual({
            state: "STARTED",
            disabled: 0,
            missing: 1,
            invalid: 0,
          });
          expect(JSON.stringify(reports)).not.toContain("omit-me");
        } else expect(reports[0]?.array).toBeUndefined();
        if (action.startsWith("logs")) {
          expect(events).toEqual(
            expected ? ["ok", "app ready\n[sensitive line hidden]\na warning\n"] : ["rejected", ""],
          );
          expect(JSON.stringify(reports)).not.toMatch(/app ready|password|a warning/);
        } else expect(events).toEqual([expected ? "ok" : "rejected"]);
        if (expected) expect(commands).toContain(expected);
        else expect(commands).toBe("");
        if (action === "launch") {
          expect(reports[0]?.targets.map((t) => t.name)).toEqual(["media"]);
          expect(reports[1]?.targets.map((t) => t.name)).toEqual(["media", "sm-preview"]);
          expect(commands).toContain(`--label io.shipmate.managed=${label}`);
          expect(commands).toContain("--cap-drop=ALL");
          expect(commands).toContain("-p 127.0.0.1:8080:80 nginx:1.27");
          expect(commands).not.toMatch(/--privileged|--mount/);
          expect(commands).not.toContain(key);
        }
      } finally {
        server.close();
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});

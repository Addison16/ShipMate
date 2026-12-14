import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const available =
  process.platform === "linux" &&
  ["bash", "jq", "curl"].every((bin) => spawnSync("which", [bin]).status === 0);

it.skipIf(!available)("measures local busy CPU ticks and the busiest readable GPU", () => {
  const dir = mkdtempSync(join(tmpdir(), "shipmate-metrics-"));
  const file = (name: string) => join(dir, name);
  try {
    const source = readFileSync(
      new URL("../../../../deploy/hosts/shipmate-host.sh", import.meta.url),
      "utf8",
    );
    writeFileSync(
      file("connector"),
      source
        .replaceAll("/etc/", file("etc/"))
        .replaceAll("/proc/stat", file("stat"))
        .replaceAll("/sys/class/drm", file("drm")),
    );
    writeFileSync(
      file("config"),
      JSON.stringify({
        platform: "docker",
        url: "http://127.0.0.1",
        token: "a".repeat(64),
        changes: false,
        targets: [],
        images: [],
        diagnostics: false,
      }),
      { mode: 0o600 },
    );
    writeFileSync(
      file("docker"),
      '#!/bin/sh\nif [ "$1" = version ]; then echo "$AFTER" >"$STAT"; echo 28.0.1; fi\n',
      { mode: 0o700 },
    );
    writeFileSync(
      file("nvidia-smi"),
      '#!/bin/sh\n[ "$*" = "--query-gpu=utilization.gpu --format=csv,noheader,nounits" ] || exit 1\nprintf "N/A\\n%s\\n" "$NVIDIA"\nexit "$STATUS"\n',
      { mode: 0o700 },
    );
    mkdirSync(file("drm/card0/device"), { recursive: true });
    const check = (after: string, nvidia: string, amd: string, status = "0") => {
      writeFileSync(file("stat"), "cpu 100 0 0 200 0 0 0 0 0 0\n");
      writeFileSync(file("drm/card0/device/gpu_busy_percent"), `${amd}\n`);
      const run = spawnSync("bash", [file("connector"), file("config"), "--check"], {
        env: {
          PATH: `${dir}:/usr/bin:/bin`,
          STAT: file("stat"),
          AFTER: after,
          NVIDIA: nvidia,
          STATUS: status,
        },
        encoding: "utf8",
        timeout: 5000,
      });
      expect(run.status, run.stderr).toBe(0);
      return JSON.parse(run.stdout);
    };
    // 25 busy, 70 idle, 5 waiting for I/O. Guest ticks are already counted in user time.
    expect(check("cpu 120 0 5 270 5 0 0 0 10 0", "64", "87")).toMatchObject({
      cpuPercent: 25,
      gpuPercent: 87,
      gpuCount: 2,
    });
    expect(check("cpu 100 0 0 210 0 0 0 0 0 0", "0", "missing")).toMatchObject({
      cpuPercent: 0,
      gpuPercent: 0,
      gpuCount: 1,
    });
    const invalid = check("cpu 100 0 0 200 0 0 0 0 0 0", "94", "101", "1");
    for (const key of ["cpuPercent", "gpuPercent", "gpuCount"])
      expect(invalid).not.toHaveProperty(key);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

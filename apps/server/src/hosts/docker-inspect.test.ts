import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

// Simulated CLI output cannot detect Go template errors. Run the real Docker CLI
// against a loopback fixture, never the developer's Docker daemon or credentials.
const docker = spawnSync("which", ["docker"], { encoding: "utf8" }).stdout?.trim();
const available =
  process.platform === "linux" &&
  docker &&
  ["bash", "jq", "curl"].every((bin) => spawnSync("which", [bin]).status === 0);

it.skipIf(!available)(
  "reports containers with and without optional Docker health data",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "shipmate-inspect-"));
    const file = (name: string) => join(dir, name);
    const server = createServer((req, res) => {
      res.setHeader("Api-Version", "1.48");
      if (req.url === "/_ping") return res.end("OK");
      const name = req.url?.match(/\/containers\/(plain|checked|stopped)\/json/)?.[1];
      if (!name) return res.writeHead(404).end();
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          Id: createHash("sha256").update(name).digest("hex"),
          Name: `/${name}`,
          RestartCount: 0,
          State: {
            Status: name === "stopped" ? "exited" : "running",
            Health:
              name === "checked"
                ? { Status: "unhealthy", Log: [{ Output: "private" }] }
                : undefined,
            ExitCode: 0,
            OOMKilled: false,
            FinishedAt: "0001-01-01T00:00:00Z",
          },
          Config: {
            Image: "example/web:1",
            ...(name === "plain"
              ? {}
              : {
                  Labels: {
                    "org.opencontainers.image.version":
                      name === "checked" ? "v1.2.3" : "private\\ninvalid",
                    other: "private",
                  },
                }),
          },
          NetworkSettings: { Ports: {} },
        }),
      );
    });
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      const script = readFileSync(
        new URL("../../../../deploy/hosts/shipmate-host.sh", import.meta.url),
        "utf8",
      );
      writeFileSync(file("connector"), script.replaceAll("/etc/", file("etc/")));
      writeFileSync(
        file("docker"),
        `#!/bin/bash
case "$1 $2" in
  "version --format") echo 28.0.1;;
  "container ls") exit 0;;
  "container inspect") exec "$CLI" --host "tcp://127.0.0.1:${port}" "$@";;
  *) exit 1;;
esac`,
        { mode: 0o700 },
      );
      writeFileSync(
        file("config"),
        JSON.stringify({
          token: "1".repeat(64),
          url: "http://127.0.0.1",
          platform: "docker",
          targets: ["plain", "checked", "stopped"],
          changes: false,
          diagnostics: false,
          images: [],
        }),
        { mode: 0o600 },
      );
      const { stdout } = await promisify(execFile)(
        "bash",
        [file("connector"), file("config"), "--check"],
        {
          env: { PATH: `${dir}:/usr/bin:/bin`, CLI: docker, HOME: dir },
          timeout: 6000,
        },
      );
      expect(stdout).not.toContain("private");
      expect(JSON.parse(stdout).targets).toMatchObject([
        { name: "checked", health: "unhealthy", state: "running", imageVersion: "1.2.3" },
        { name: "plain", health: "none", state: "running" },
        { name: "stopped", health: "none", state: "exited" },
      ]);
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  10_000,
);

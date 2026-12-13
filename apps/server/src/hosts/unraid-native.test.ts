import { execFile, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { Poll, validateChange } from "./policy.js";

const supported =
  process.platform === "linux" &&
  ["bash", "curl", "jq"].every((tool) => spawnSync("which", [tool]).status === 0);
const key = "a".repeat(64);
const token = "b".repeat(64);
const identity = "c".repeat(64);

describe.skipIf(!supported)("native Unraid adapter", () => {
  async function fixture(scenario: string) {
    const dir = mkdtempSync(join(tmpdir(), "unraid-test-"));
    const file = (name: string) => join(dir, name);
    const mutations: unknown[] = [];
    const polls: string[] = [];
    let reads = 0;
    const server = createServer(async (req, res) => {
      const body: Buffer[] = [];
      for await (const chunk of req) body.push(chunk);
      const raw = Buffer.concat(body).toString();
      const payload = JSON.parse(raw);
      const reply = (value: unknown) => res.end(JSON.stringify(value));
      if (req.url === "/graphql") {
        if (req.headers["x-api-key"] !== key || req.headers.authorization) {
          res.writeHead(401).end();
          return;
        }
        if (payload.query.startsWith("mutation")) {
          mutations.push(payload);
          if (scenario === "denied") return reply({ errors: [{ message: "access denied" }] });
          return reply({
            data: {
              docker: {
                result: {
                  id: `tower:${identity}`,
                  names: ["/media"],
                  state: scenario === "stop" ? "EXITED" : "RUNNING",
                },
              },
            },
          });
        }
        if (payload.query.startsWith("query ShipmateMetrics")) {
          if (scenario === "no-metrics")
            return reply({ errors: [{ message: "field unavailable" }] });
          return reply({
            data: {
              metrics: {
                memory: { total: "8388608000", available: "4194304000" },
                cpu: { percentTotal: 13 },
              },
            },
          });
        }
        reads++;
        if (scenario === "redirect") res.writeHead(302, { location: "/redirected" });
        return reply({
          data: {
            info: {
              time: "2026-01-14T12:10:00.789Z",
              os: { uptime: "2026-01-14T12:00:00.321Z" },
              versions: {
                core: { unraid: "7.2.3", api: scenario === "legacy" ? "4.35.1" : "4.36.0" },
              },
            },
            vars: { mdState: "STARTED", mdNumDisabled: 0, mdNumMissing: 1, mdNumInvalid: 0 },
            array: { capacity: { kilobytes: { used: "82", total: "100" } } },
            docker: {
              containers: [
                {
                  id: `tower:${scenario === "replaced" && reads > 1 ? "d".repeat(64) : identity}`,
                  names: ["/media"],
                  state: "RUNNING",
                  status: "Up 1 hour (healthy)",
                  image: "nginx:1.27",
                  ports: [{ publicPort: 3000 }, { publicPort: 3000 }, {}],
                },
                {
                  id: "d".repeat(64),
                  names: ["/hidden", "/media"],
                  state: "RUNNING",
                  status: "private",
                  image: "private",
                  ports: [],
                },
              ],
            },
          },
        });
      }
      if (
        req.url !== "/api/host-connector/poll" ||
        req.headers.authorization !== `Bearer ${token}` ||
        req.headers["x-api-key"] ||
        polls.length > 1
      ) {
        res.writeHead(401).end();
        return;
      }
      polls.push(raw);
      if (payload.result) return reply({ job: null });
      return reply({
        job: {
          id: "38087133-2095-405e-921b-05fa3ff307fe",
          platform: "unraid",
          version: "7.2.3",
          policy: payload.report.policy,
          expires: Date.now() + 60000,
          identity,
          state: "running",
          automatic: scenario === "automatic",
          change: {
            target: "media",
            action: ["start", "stop", "remove"].includes(scenario) ? scenario : "restart",
          },
        },
      });
    });
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      for (const name of ["unraid-api.sh", "shipmate-host.sh"]) {
        writeFileSync(
          file(name),
          readFileSync(new URL(`../../../../deploy/hosts/${name}`, import.meta.url)),
          { mode: 0o600 },
        );
      }
      writeFileSync(file("key"), `${key}\n`, { mode: 0o600 });
      if (scenario === "exposed-key") chmodSync(file("key"), 0o644);
      writeFileSync(
        file("config"),
        JSON.stringify({
          url,
          token,
          platform: "unraid",
          targets: ["media"],
          changes: scenario !== "readonly",
          images: [],
          diagnostics: false,
          disk: "/must-not-read-local-files",
          unraidApi: { url: `${url}/graphql`, keyFile: file("key"), array: true },
        }),
        { mode: 0o600 },
      );
      writeFileSync(file("curl"), '#!/bin/bash\necho "$*" >> "$LOG"\nexec /usr/bin/curl "$@"\n', {
        mode: 0o700,
      });
      writeFileSync(file("docker"), '#!/bin/bash\necho local-docker >> "$LOG"\nexit 1\n', {
        mode: 0o700,
      });
      const result = await promisify(execFile)(
        "bash",
        [file("shipmate-host.sh"), file("config"), "--once"],
        {
          env: { PATH: `${dir}:/usr/bin:/bin`, LOG: file("args") },
          timeout: 12000,
        },
      );
      const output = [
        result.stdout,
        result.stderr,
        readFileSync(file("args"), "utf8"),
        ...polls,
      ].join(" ");
      expect(output).not.toContain(key);
      expect(output).not.toContain(token);
      expect(output).not.toMatch(/hidden|private|local-docker/);
      expect(polls).toHaveLength(2);
      const [first, last] = polls.map((p) => Poll.parse(JSON.parse(p)));
      return { mutations, report: first?.report, ok: last?.result?.ok };
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("uses real GraphQL transport, filters aliases and credentials, refuses read-only jobs", async () => {
    const r = await fixture("readonly");
    expect(r.mutations).toHaveLength(0);
    expect(r.ok).toBe(false);
    expect(r.report).toMatchObject({
      native: true,
      nativeRestart: true,
      platform: "unraid",
      version: "7.2.3",
      changes: false,
      targets: [
        {
          identity,
          name: "media",
          state: "running",
          health: "healthy",
          image: "nginx:1.27",
          ports: [3000],
        },
      ],
      uptimeSeconds: 600,
      cpuPercent: 13,
      totalMiB: 8000,
      availableMiB: 4000,
      diskUsedPercent: 82,
      array: { state: "STARTED", disabled: 0, missing: 1, invalid: 0 },
    });
  });
  it.each(["start", "stop", "restart"])(
    "sends one %s by immutable container ID",
    async (action) => {
      const r = await fixture(action);
      expect(r.ok).toBe(true);
      expect(r.mutations).toEqual([
        {
          query: expect.stringContaining(`result: ${action}(id: $id)`),
          variables: { id: identity },
        },
      ]);
    },
  );
  it.each(["replaced", "automatic", "remove"])("rejects %s before mutation", async (scenario) => {
    const r = await fixture(scenario);
    expect(r.ok).toBe(false);
    expect(r.mutations).toHaveLength(0);
  });
  it("declines restart on older Unraid APIs without attempting a stop/start fallback", async () => {
    const r = await fixture("legacy");
    const report = r.report;
    if (!report) throw new Error("Missing native report");
    expect(report.nativeRestart).toBe(false);
    const target = { host: "tower", target: "media" };
    expect(() => validateChange(report, { ...target, action: "restart" })).toThrow(/restart/i);
    expect(validateChange(report, { ...target, action: "stop" }).identity).toBe(identity);
    expect(r.ok).toBe(false);
    expect(r.mutations).toHaveLength(0);
  });
  it("does not invent missing host telemetry or retry an API error", async () => {
    const missing = await fixture("no-metrics");
    expect(missing.report).not.toHaveProperty("totalMiB");
    expect(missing.report).not.toHaveProperty("load");
    const denied = await fixture("denied");
    expect(denied.ok).toBe(false);
    expect(denied.mutations).toHaveLength(1);
  });
  it.each(["exposed-key", "redirect"])("fails closed on %s", async (scenario) => {
    await expect(fixture(scenario)).rejects.toThrow(/Unraid/);
  });
});

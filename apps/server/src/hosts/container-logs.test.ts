import { expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, testApp } from "../testing.js";

it.skipIf(!TEST_DATABASE_URL)(
  "delivers on-demand logs once to the owner without retaining log contents",
  async () => {
    const { app } = await testApp(TEST_DATABASE_URL as string);
    try {
      const owner = await app.inject({
        method: "POST",
        url: "/api/setup",
        payload: { email: "owner@example.com", displayName: "Owner", password: "correct horse" },
      });
      const cookie = String(owner.headers["set-cookie"]).split(";")[0] ?? "";
      const post = (url: string, payload: object, session = cookie) =>
        app.inject({ method: "POST", url, headers: { cookie: session }, payload });
      const { token, id } = (
        await post("/api/hosts", { name: "tower", platform: "unraid" })
      ).json();
      const path = `/api/servers/${id}/logs`;
      const item = { target: "example" };
      const report = {
        platform: "unraid",
        version: "7.2.3",
        changes: false,
        policy: "b".repeat(64),
        diagnostics: false,
        images: [],
        targets: [{ name: item.target, state: "running", identity: "a".repeat(64), logs: true }],
        cpuPercent: 42,
        totalMiB: 200,
        availableMiB: 60,
        diskUsedPercent: 59,
        gpuPercent: 21,
        gpuCount: 1,
      };
      const poll = async (update: object = {}, logResult?: object) =>
        (
          await app.inject({
            method: "POST",
            url: "/api/host-connector/poll",
            headers: { authorization: `Bearer ${token}` },
            payload: { report: { ...report, ...update }, logResult },
          })
        ).json();
      expect((await post(path, item, "")).statusCode).toBe(401);
      expect((await post(path, item)).statusCode).toBe(409);
      await poll({ native: true });
      expect((await post(path, item)).statusCode).toBe(409);
      await poll({ targets: [{ ...report.targets[0], logs: false }] });
      expect((await post(path, item)).statusCode).toBe(409);
      await poll();
      expect((await post(path, { target: "other" })).statusCode).toBe(409);
      expect((await post(path, { ...item, tail: 5000 })).statusCode).toBe(400);
      const start = async () => {
        const response = post(path, item).then((r) => r);
        const query = await vi.waitFor(
          async () => {
            const { logRequest } = await poll();
            expect(logRequest?.target).toBe("example");
            return logRequest;
          },
          { timeout: 3000 },
        );
        return { query, response };
      };
      const { query, response } = await start();
      expect((await poll()).logRequest).toBeUndefined();
      expect((await post(path, item)).statusCode).toBe(409);
      const text = "PRIVATE-SAMPLE <script> inert";
      await poll({}, { id: query.id, ok: true, text });
      const r = await response;
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(r.json()).toEqual({ text });
      const dashboard = await app.services.hosts.dashboard();
      expect(dashboard[0]?.samples?.at(-1)).toMatchObject({
        cpu: 42,
        gpu: 21,
        memory: 70,
        disk: 59,
      });
      expect(JSON.stringify(dashboard)).not.toContain(text);
      expect(JSON.stringify(await app.services.audit.list({ limit: 10 }))).not.toContain(text);
      const changed = await start();
      await poll({ policy: "c".repeat(64) }, { id: changed.query.id, ok: true, text });
      expect((await changed.response).statusCode).toBe(409);
    } finally {
      await app.close();
    }
  },
  20000,
);

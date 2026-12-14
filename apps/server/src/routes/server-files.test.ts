import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { users } from "@shipmate/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../config.js";
import { FileRoot } from "../hosts/file-root.js";
import { TEST_DATABASE_URL, testApp } from "../testing.js";

describe.skipIf(!TEST_DATABASE_URL || process.platform !== "linux")(
  "read-only server files",
  () => {
    let app: Awaited<ReturnType<typeof testApp>>["app"];
    let owner = "",
      admin = "",
      id = "",
      api = "",
      root = "",
      tower = "";
    const post = (url: string, payload: object, cookie = owner) =>
      app.inject({ url, method: "POST", payload, headers: { cookie } });
    const get = (path = "", cookie = owner) =>
      app.inject({ url: api, query: { path }, headers: { cookie } });
    const share = (path = "Demo/Read me.txt", ttl = "1h") => post(`${api}/shares`, { path, ttl });
    const shared = "/api/shared/files/download";
    const form = (url: string, body: Record<string, string>, cookie = "") =>
      app.inject({
        url,
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams(body).toString(),
      });
    const read = (token: string) => form(shared, { token });
    const file = "Demo/Read me.txt";
    const login = { email: "owner@example.com", password: "correct horse" };
    beforeAll(async () => {
      root = mkdtempSync(join(tmpdir(), "server-files-"));
      tower = join(root, "tower");
      mkdirSync(join(tower, "Demo"), { recursive: true });
      writeFileSync(join(tower, file), "Hello");
      writeFileSync(join(tower, "empty.txt"), "");
      ({ app } = await testApp(TEST_DATABASE_URL as string, { env: { SHIPMATE_FILE_ROOT: root } }));
      const first = await post("/api/setup", { ...login, displayName: "Owner" });
      owner = String(first.headers["set-cookie"]).split(";")[0] ?? "";
      const email = "admin@example.com";
      await post("/api/users", { ...login, email, displayName: "Admin", role: "admin" });
      admin =
        String((await post("/api/auth/login", { ...login, email })).headers["set-cookie"]).split(
          ";",
        )[0] ?? "";
      id = (await post("/api/hosts", { name: "tower", platform: "unraid" })).json().id;
      api = `/api/servers/${id}/files`;
    });
    afterAll(async () => {
      await app?.close();
      if (root) rmSync(root, { recursive: true, force: true });
    });
    it("requires a real pairing, an owner and an explicit directory", async () => {
      expect((await get("", "")).statusCode).toBe(401);
      expect((await get("", admin)).statusCode).toBe(403);
      expect((await post(`${api}/download`, { path: file }, admin)).statusCode).toBe(403);
      expect((await post(`${api}/shares`, { path: file, ttl: "1h" }, admin)).statusCode).toBe(403);
      const missing = (await post("/api/hosts", { name: "other", platform: "docker" })).json().id;
      expect(
        (
          await app.inject({ url: `/api/servers/${missing}/files`, headers: { cookie: owner } })
        ).json().enabled,
      ).toBe(false);
      expect(
        (await app.inject({ url: "/api/servers/tower/files", headers: { cookie: owner } }))
          .statusCode,
      ).toBe(404);
      const config = loadConfig({
        DATABASE_URL: "test",
        SHIPMATE_DATA_DIR: join(root, "test-data"),
      });
      await expect(new FileRoot(config, "tower").list("")).rejects.toThrow();
      await expect(
        new FileRoot({ ...config, SHIPMATE_FILE_ROOT: root }, "tower").list(""),
      ).rejects.toThrow();
      await expect(
        new FileRoot({ ...config, SHIPMATE_FILE_ROOT: "/" }, "etc").list(""),
      ).rejects.toThrow();
    });
    it("shares individual files or multiple chosen locations without crossing roots", async () => {
      const places = `${tower}.locations`;
      mkdirSync(join(places, "Demo"), { recursive: true });
      writeFileSync(join(places, file), "Other root");
      writeFileSync(join(places, "single.txt"), "One file");
      writeFileSync(join(places, ".env"), "private");
      symlinkSync(tower, join(places, "alias"));
      try {
        const list = (await get()).json();
        expect(
          list.entries
            .filter((entry: { location?: boolean }) => entry.location)
            .map((entry: { name: string }) => entry.name),
        ).toEqual(["Demo", "single.txt"]);
        expect((await get(":Demo")).json().entries[0].name).toBe("Read me.txt");
        expect((await post(`${api}/download`, { path: file })).body).toBe("Hello");
        expect((await post(`${api}/download`, { path: `:${file}` })).body).toBe("Other root");
        expect((await get(":Demo", admin)).statusCode).toBe(403);
        for (const path of [
          ":",
          ":..",
          ":/tower",
          ":Demo/../single.txt",
          ":alias/empty.txt",
          ":.env",
          "::Demo",
          ":other:foo",
        ]) {
          expect((await get(path)).statusCode).toBe(404);
          expect((await share(path)).statusCode).toBe(404);
        }
        const one = (await share(":single.txt")).json();
        const dl = await read(one.token);
        expect(dl.body).toBe("One file");
        expect(dl.headers["content-disposition"]).toContain("''single.txt");
        rmSync(join(places, "single.txt"));
        expect((await read(one.token)).statusCode).toBe(404);
        expect(
          (
            await app.inject({
              method: "DELETE",
              url: `${api}/shares/${one.id}`,
              headers: { cookie: owner },
            })
          ).statusCode,
        ).toBe(200);
        const only = join(root, "other.locations");
        mkdirSync(only);
        writeFileSync(join(only, "separate.txt"), "other");
        expect((await share(":separate.txt")).statusCode).toBe(404);
        const service = new FileRoot(
          loadConfig({
            DATABASE_URL: "test",
            SHIPMATE_FILE_ROOT: root,
            SHIPMATE_DATA_DIR: join(tmpdir(), "shipmate-outside"),
          }),
          "other",
        );
        expect((await service.list("")).entries.map((e) => e.name)).toEqual(["separate.txt"]);
      } finally {
        rmSync(places, { recursive: true, force: true });
        rmSync(join(root, "other.locations"), { recursive: true, force: true });
      }
    });
    it("denies traversal, secrets, links, pipes, hidden names and cross-host access", async () => {
      writeFileSync(join(root, "outside.txt"), "private");
      for (const name of [".env", "connector.json", "private.pem", "unraid.key"])
        writeFileSync(join(tower, name), "private");
      symlinkSync(root, join(tower, "escape"));
      symlinkSync(join(root, "outside.txt"), join(tower, "link.txt"));
      linkSync(join(root, "outside.txt"), join(tower, "hard.txt"));
      execFileSync("mkfifo", [join(tower, "pipe")]);
      const listing = await get();
      expect(listing.json()).toMatchObject({
        enabled: true,
        path: "",
        truncated: false,
        entries: [
          { name: "Demo", dir: true },
          { name: "empty.txt", dir: false },
        ],
      });
      expect((await get("Demo")).json().entries).toMatchObject([
        { name: "Read me.txt", dir: false, size: 5 },
      ]);
      expect((await get("../")).statusCode).toBe(404);
      for (const path of [
        "/etc/passwd",
        "../outside.txt",
        "Demo/../../outside.txt",
        "Demo\\outside.txt",
        "Demo/./Read me.txt",
        "escape/outside.txt",
        "link.txt",
        "hard.txt",
        "pipe",
        "connector.json",
        "unraid.key",
        ".env",
        "private.pem",
        "Demo",
      ]) {
        expect((await post(`${api}/download`, { path })).statusCode, path).toBe(404);
        expect((await share(path)).statusCode, path).toBe(404);
      }
    });
    it("streams attachments via form posts, stores only hashes, and supports revocation and expiry", async () => {
      const direct = await form(`${api}/download`, { path: file }, owner);
      expect(direct.body).toBe("Hello");
      expect(direct.headers["content-disposition"]).toContain(
        "attachment; filename*=UTF-8''Read%20me.txt",
      );
      expect(direct.headers["content-type"]).toBe("application/octet-stream");
      expect((await post(`${api}/download`, { path: "empty.txt" })).body).toBe("");
      expect((await share(file, "30d")).statusCode).toBe(400);
      const { token, id: link } = (await share(file, "24h")).json();
      expect(token).toMatch(/^[a-zA-Z0-9_-]{43}$/);
      expect((await get()).body).not.toContain(token);
      expect(JSON.stringify(await app.services.settings.getJson("serverFileShares"))).not.toContain(
        token,
      );
      const result = await read(token);
      expect(result.headers["cache-control"]).toBe("no-store");
      expect(result.headers["x-content-type-options"]).toBe("nosniff");
      expect(result.body).toBe("Hello");
      expect((await read("a".repeat(43))).statusCode).toBe(404);
      const revoke = (cookie: string) =>
        app.inject({ method: "DELETE", url: `${api}/shares/${link}`, headers: { cookie } });
      expect((await revoke(admin)).statusCode).toBe(403);
      expect((await revoke(owner)).statusCode).toBe(200);
      expect((await read(token)).statusCode).toBe(404);
      const expires = (await share()).json().token;
      const time = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3600_001);
      try {
        expect((await read(expires)).statusCode).toBe(404);
      } finally {
        time.mockRestore();
      }
    });
    it("invalidates links on file changes, removal of pairing or loss of owner access", async () => {
      const old = (await share(file, "7d")).json().token;
      writeFileSync(join(tower, file), "new contents");
      expect((await read(old)).statusCode).toBe(404);
      const token = (await share()).json().token;
      await app.inject({ url: `/api/hosts/${id}`, method: "DELETE", headers: { cookie: owner } });
      expect((await read(token)).statusCode).toBe(404);
      id = (await post("/api/hosts", { name: "tower", platform: "unraid" })).json().id;
      api = `/api/servers/${id}/files`;
      expect((await read(token)).statusCode).toBe(404);
      const another = (await share()).json().token;
      await app.db.update(users).set({ role: "admin" }).where(eq(users.email, login.email));
      expect((await read(another)).statusCode).toBe(404);
    });
  },
);

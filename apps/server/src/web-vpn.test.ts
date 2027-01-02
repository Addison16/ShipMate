import { claudeCliArgs, codexCliArgs } from "@shipmate/crew";
import { describe, expect, it, vi } from "vitest";
import { WebService } from "./services/web.js";
import { WebVpnService, workerArgs } from "./services/web-vpn.js";
import { TEST_DATABASE_URL, testApp } from "./testing.js";

function store(saved: unknown = null) {
  return {
    getJson: async <T>() => saved as T,
    setJson: async (_key: string, value: unknown) => {
      saved = value;
    },
  };
}

describe("web VPN", () => {
  it("defaults off, persists the roster and covers future agents in all mode", async () => {
    const db = store();
    const vpn = new WebVpnService(db);
    await vpn.load();
    expect(vpn.uses("a")).toBe(false);
    await vpn.save({ mode: "selected", agents: ["a", "a"] });
    const again = new WebVpnService(db);
    await again.load();
    expect(again.settings.agents).toEqual(["a"]);
    expect(again.uses("a")).toBe(true);
    expect(again.uses("b")).toBe(false);
    await again.save({ mode: "all", agents: [] });
    expect(again.uses("future")).toBe(true);
    await again.save({ mode: "off", agents: [] });
    expect(again.uses("a")).toBe(false);
  });

  it("keeps a bad stored policy from silently switching everyone to direct", async () => {
    const vpn = new WebVpnService(store({ mode: "invalid" }));
    await vpn.load();
    expect(vpn.uses("any")).toBe(true);
    await expect(vpn.save({ mode: "selected", agents: [] })).rejects.toThrow();
    expect(vpn.uses("any")).toBe(true);
  });

  it("keeps lookups and direct requests out of the host, including during an outage", async () => {
    const direct = vi.fn();
    const web = new WebService(
      store({ source: "searxng", searxngUrl: "https://private.example" }),
      { fetch: direct, lookup: direct },
    );
    const send = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({ text: "Hello" })
      .mockRejectedValue(new Error("private docker diagnostic"));
    const vpn = new WebVpnService(store(), send);
    await vpn.save({ mode: "selected", agents: ["sailor"] });
    expect(vpn.forAgent("another", web)).toBe(web);
    const agent = vpn.forAgent("sailor", web);
    const signal = new AbortController().signal;
    await agent.search("weather", 2, undefined, signal);
    expect(send).toHaveBeenCalledWith({ op: "search", query: "weather", limit: 2 }, signal);
    expect(await agent.read("https://example.org", 20, 3, "find", signal)).toEqual({
      text: "Hello",
    });
    expect(send).toHaveBeenCalledWith(
      {
        op: "read",
        address: "https://example.org",
        from: 20,
        page: 3,
        find: "find",
        official: false,
      },
      signal,
    );
    await expect(agent.search("query")).rejects.toThrow();
    await expect(agent.read("https://example.org")).rejects.toThrow();
    const result = await vpn.test();
    expect(result.ok).toBe(false);
    expect(result.message).not.toContain("diagnostic");
    expect(direct).not.toHaveBeenCalled();
  });

  it("honors disabled built-in tools even when a worker is available", async () => {
    const send = vi.fn();
    const vpn = new WebVpnService(store(), send);
    await vpn.save({ mode: "all", agents: [] });
    const agent = vpn.forAgent("a", new WebService(store({ source: "off", readPages: false })));
    await expect(agent.search("test")).rejects.toThrow("turned off");
    await expect(agent.read("https://example.com")).rejects.toThrow("turned off");
    expect(send).not.toHaveBeenCalled();
  });

  it("disables competing native search without weakening the CLI tool restrictions", () => {
    const args = claudeCliArgs({
      disableNativeWeb: true,
      settings: { allowedTools: ["WebSearch", "WebFetch(domain:example.com)", "mcp__shipmate"] },
      lockdown: { disallowedTools: ["Bash"] },
    });
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__shipmate");
    expect(args[args.indexOf("--disallowedTools") + 1]).toBe("Bash,WebSearch,WebFetch");
    expect(codexCliArgs({ cwd: "/w", disableNativeWeb: true })).toContain('web_search="disabled"');
    expect(codexCliArgs({ cwd: "/w" })).not.toContain('web_search="disabled"');
  });
});

describe.skipIf(!TEST_DATABASE_URL)("web VPN access and assigned tools", () => {
  it("restricts policy to owners and routes only assigned catalog tools", async () => {
    const { app } = await testApp(TEST_DATABASE_URL as string, { env: { SHIPMATE_MCP: "on" } });
    try {
      const url = "/api/settings/web-vpn";
      const owner = await app.inject({
        method: "POST",
        url: "/api/setup",
        payload: { email: "owner@example.org", displayName: "Owner", password: "example password" },
      });
      const headers = { cookie: String(owner.headers["set-cookie"]).split(";")[0] ?? "" };
      const admin = { email: "admin@example.org", password: "another example" };
      await app.inject({
        method: "POST",
        url: "/api/users",
        headers,
        payload: { ...admin, displayName: "Admin", role: "admin" },
      });
      const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: admin });
      const other = { cookie: String(login.headers["set-cookie"]).split(";")[0] ?? "" };
      for (const method of ["GET", "PUT", "POST"] as const) {
        expect(
          (
            await app.inject({
              method,
              url: method === "POST" ? `${url}/test` : url,
              headers: other,
            })
          ).statusCode,
        ).toBe(403);
      }
      const { mcp, crew } = app.services;
      const folder = crew.captain();
      const policy = (await app.inject({ method: "GET", url, headers })).json();
      expect(policy.settings.mode).toBe("off");
      const select = (slug: string) =>
        app.inject({ method: "PUT", url, headers, payload: { mode: "selected", agents: [slug] } });
      expect((await select("missing-agent")).statusCode).toBe(400);
      expect((await select(folder.slug)).statusCode).toBe(200);
      const assigned = {
        ...folder,
        manifest: { ...folder.manifest, mcp: ["browser", "fetch", "web-search", "filesystem"] },
      };
      const { servers } = await mcp.serversFor(assigned);
      for (const id of ["browser", "fetch", "web-search"] as const) {
        expect(servers[id]).toMatchObject({ command: "docker", args: workerArgs(id), env: {} });
      }
      expect(servers.filesystem).toMatchObject({ command: "npx" });
      const another = await mcp.serversFor({ ...assigned, slug: "another" });
      expect(another.servers.browser).toMatchObject({ command: "npx" });
      expect(another.servers["web-search"]).toBeUndefined();
      expect(
        (await mcp.serversFor({ ...folder, manifest: { ...folder.manifest, mcp: [] } })).servers,
      ).toEqual({});
    } finally {
      await app.close();
    }
  });
});

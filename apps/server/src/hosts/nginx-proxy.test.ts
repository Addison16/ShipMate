import { SecretVault } from "@shipmate/providers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HostSshRequest } from "./host-ssh.js";
import { proxyFixture } from "./nginx-proxy.fixture.js";
import { ProxySession, parseProxyLogin } from "./nginx-proxy.js";

const vault = new SecretVault("an isolated server test");
const domain = "printer.example.test";
const destination = "192.168.1.248";
const allowed = async () => true;
describe("Nginx Proxy Manager", () => {
  let f: Awaited<ReturnType<typeof proxyFixture>>;
  beforeEach(async () => {
    f = await proxyFixture();
    return f.close;
  });
  const connect = (extra = {}) =>
    ProxySession.connect(vault, "owner", parseProxyLogin({ ...f.input, ...extra }));
  const plan = async () => {
    const api = await connect();
    const { change } = await api.plan(domain, destination, allowed);
    if (!change) throw new Error("Expected a change");
    return { api, change };
  };

  it("accepts only owner origins and requires explicit consent for private HTTP", () => {
    for (const origin of [
      "http://public.example.test",
      "http://169.254.169.254",
      "https://name:pw@example.test",
      "https://example.test/api",
      "file:///",
      "https://example.test?foo",
      "http://192.168.4.999",
    ]) {
      expect(() => parseProxyLogin({ ...f.input, origin })).toThrow();
    }
    expect(() => parseProxyLogin({ ...f.input, allowLanHttp: false })).toThrow(/HTTPS/);
    expect(parseProxyLogin({ ...f.input, origin: "https://npm.example.test:8181/" }).origin).toBe(
      "https://npm.example.test:8181",
    );
    expect(f.calls).toEqual([]);
  });

  it("limits tool arguments to one exact domain and a private destination", () => {
    const req = { host: "tower", operation: "proxy", domain, destination };
    for (const patch of [
      { domain: "*.example.test" },
      { domain: "printer.example.test/path" },
      { domain: "printer.example.test:7125" },
      { destination: "127.0.0.1" },
      { destination: "192.168.1.12:80" },
      { destination: "172.32.1.1" },
      { destination: "8.8.8.8" },
      { origin: "https://example.test" },
      { command: "foo" },
      { port: 80 },
    ])
      expect(HostSshRequest.safeParse({ ...req, ...patch }).success).toBe(false);
    expect(HostSshRequest.parse({ ...req, domain: domain.toUpperCase() })).toEqual(req);
  });

  it("checks the API before login and never follows a credential redirect or reflects error content", async () => {
    f.settings.wrongApi = true;
    await expect(connect()).rejects.toThrow(/2.x/);
    expect(f.calls).toEqual(["GET /api/"]);
    f.settings.wrongApi = false;
    f.settings.redirect = true;
    await expect(connect()).rejects.toThrow(/Could not reach/);
    expect(f.calls.join(" ")).not.toContain("wrong");
    f.settings.redirect = false;
    f.settings.refuse = true;
    await expect(connect()).rejects.toThrow(/^Nginx Proxy Manager refused access/);
  });

  it("supports a second factor, refuses expired sessions and keeps login details private", async () => {
    f.settings.twoFactor = true;
    await expect(connect()).rejects.toThrow(/verification code/);
    const session = await connect({ code: "045329" });
    expect(JSON.stringify(session)).not.toMatch(/private-|045329|owner@/);
    f.settings.ttl = -10;
    await expect(connect({ code: "045329" })).rejects.toThrow(/current session/);
  });

  it("inspects one exact host with no write and no exposed snippets", async () => {
    const session = await connect();
    const view = await session.plan(domain, undefined, allowed);
    expect(view).toMatchObject({
      current: {
        domain,
        from: f.row.forward_host,
        port: 7125,
        scheme: "http",
        forceSsl: true,
        certificateId: 7,
        locations: 1,
        advanced: true,
      },
      alreadySet: false,
    });
    expect(JSON.stringify(view)).not.toMatch(/private-|internal-only|other.example.test/);
    expect(await session.plan(domain, f.row.forward_host, allowed)).toEqual({
      ...view,
      alreadySet: true,
    });
    expect(f.writes).toHaveLength(0);
  });

  it("refuses missing, duplicate, shared, disabled and inconsistent hosts", async () => {
    const session = await connect();
    const review = () => session.plan(domain, destination, allowed);
    f.row.domain_names = ["*.example.test"];
    await expect(review()).rejects.toThrow(/exact/);
    f.row.domain_names = [domain];
    f.settings.duplicate = true;
    await expect(review()).rejects.toThrow(/duplicate/);
    f.settings.duplicate = false;
    f.row.domain_names.push("another.example.test");
    await expect(review()).rejects.toThrow(/multiple domains/);
    f.row.domain_names = [domain];
    f.row.enabled = 0;
    await expect(review()).rejects.toThrow(/disabled/);
    f.row.enabled = 1;
    f.row.certificate_id = 0;
    await expect(review()).rejects.toThrow(/SSL/);
    expect(f.writes).toHaveLength(0);
  });

  it("rejects revoked permissions, replaced sessions and stale settings before dispatch", async () => {
    const { api, change } = await plan();
    const sent = vi.fn();
    await expect(api.apply(change, async () => false, sent)).rejects.toThrow(/permission/);
    await expect((await connect()).apply(change, allowed, sent)).rejects.toThrow(/changed/);
    f.row.access_list_id++;
    await expect(api.apply(change, allowed, sent)).rejects.toThrow(/changed/);
    expect(sent).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(0);
  });

  it("submits only forward_host and reads the resulting configuration", async () => {
    const { api, change } = await plan();
    const sent = vi.fn();
    const result = await api.apply(change, allowed, sent);
    expect(result).toMatchObject({
      outcome: "completed",
      retry: false,
      verified: { domain, to: destination, port: 7125, certificateId: 7 },
    });
    expect(sent).toHaveBeenCalledOnce();
    expect(f.writes).toEqual([{ forward_host: destination }]);
    expect(f.calls.at(-1)).toBe("GET /api/nginx/proxy-hosts/18");
  });

  it.each(["drift", "offline", "lostReply"] as const)(
    "does not claim success or retry after %s",
    async (fault) => {
      const { api, change } = await plan();
      f.settings[fault] = true;
      await expect(api.apply(change, allowed, vi.fn())).rejects.toThrow(
        /could not be verified|Could not reach/,
      );
      expect(f.writes).toHaveLength(1);
    },
  );
});

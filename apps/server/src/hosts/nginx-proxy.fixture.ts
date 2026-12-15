import { once } from "node:events";
import { createServer } from "node:http";

// An isolated NPM 2.x endpoint shared by transport and owner-approval tests.
export async function proxyFixture() {
  const row = {
    id: 18,
    domain_names: ["printer.example.test"],
    forward_scheme: "http",
    forward_host: "192.168.1.12",
    forward_port: 7125,
    enabled: 1,
    ssl_forced: true,
    certificate_id: 7,
    hsts_enabled: true,
    hsts_subdomains: false,
    http2_support: 1,
    access_list_id: 3,
    locations: [{ path: "/custom", forward_host: "internal-only" }],
    advanced_config: "internal-only",
    meta: { nginx_online: true, nginx_err: "" },
    modified_on: "yesterday",
  };
  const settings = {
    twoFactor: false,
    redirect: false,
    refuse: false,
    duplicate: false,
    offline: false,
    drift: false,
    wrongApi: false,
    lostReply: false,
    ttl: 3600000,
  };
  const writes: unknown[] = [];
  const calls: string[] = [];
  const token = "private-test-session-token";
  const server = createServer(async (req, res) => {
    const route = `${req.method} ${req.url}`;
    calls.push(route);
    const reply = (data: unknown, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const session = () =>
      reply({ token, expires: new Date(Date.now() + settings.ttl).toISOString() });
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    if (route === "GET /api/")
      return reply({
        status: "OK",
        version: { major: settings.wrongApi ? 1 : 2, minor: 17, revision: 1 },
      });
    if (route === "POST /api/tokens") {
      if (settings.redirect) {
        res.writeHead(307, { location: "/wrong" });
        return res.end();
      }
      if (
        settings.refuse ||
        body.identity !== "owner@example.test" ||
        body.secret !== "private-pass"
      )
        return reply({ message: "internal-only" }, 401);
      if (settings.twoFactor)
        return reply({ requires_2fa: true, challenge_token: "private-challenge" });
      return session();
    }
    if (
      route === "POST /api/tokens/2fa" &&
      body.code === "045329" &&
      body.challenge_token === "private-challenge"
    )
      return session();
    if (req.headers.authorization !== `Bearer ${token}`) return reply({}, 403);
    if (route === "GET /api/nginx/proxy-hosts")
      return reply([
        row,
        ...(settings.duplicate ? [{ ...row, id: 19 }] : []),
        { id: 20, domain_names: ["other.example.test"] },
      ]);
    if (route === "GET /api/nginx/proxy-hosts/18") return reply(row);
    if (route === "PUT /api/nginx/proxy-hosts/18") {
      writes.push(body);
      row.forward_host = body.forward_host;
      row.modified_on = "today";
      if (settings.drift) row.certificate_id++;
      if (settings.offline) row.meta = { nginx_online: false, nginx_err: "internal-only" };
      if (settings.lostReply) return res.destroy();
      return reply(row);
    }
    reply({ message: "internal-only" }, 404);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("No test port");
  return {
    input: {
      origin: `http://127.0.0.1:${addr.port}`,
      container: "media",
      allowLanHttp: true,
      email: "owner@example.test",
      password: "private-pass",
    },
    settings,
    row,
    writes,
    calls,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

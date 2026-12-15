import { createHash } from "node:crypto";
import { isIPv4 } from "node:net";
import type { ApprovalDto } from "@shipmate/core";
import type { SecretVault } from "@shipmate/providers";
import { z } from "zod";
import { HttpError } from "../auth.js";

export const ProxyDomain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
    "Use one exact domain name.",
  );
function lan(ip: string) {
  return isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);
}
export const ProxyForwardIp = z.string().refine(lan, "Use a private IPv4 address without a port.");
const login = z
  .object({
    origin: z.string().trim().max(320),
    container: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/),
    email: z.string().trim().email().max(254),
    password: z.string().min(1).max(1024),
    code: z
      .string()
      .regex(/^[0-9]{6,8}$/)
      .optional(),
    allowLanHttp: z.boolean().optional(),
  })
  .strict();
const failure = (message: string) => new HttpError(409, message);
export function parseProxyLogin(raw: unknown) {
  const data = login.safeParse(raw);
  if (!data.success)
    throw new HttpError(
      400,
      "Check the container name, Nginx Proxy Manager address, email, password and optional verification code.",
    );
  const input = data.data;
  let url: URL;
  try {
    url = new URL(input.origin);
  } catch {
    throw new HttpError(400, "Enter the full Nginx Proxy Manager admin address.");
  }
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !/^https?:\/\/[^/?#\\@\s]+\/?$/i.test(input.origin)
  )
    throw new HttpError(
      400,
      "Enter only the admin address with scheme and port. Leave out credentials and paths.",
    );
  if (
    url.protocol !== "https:" &&
    !(
      input.allowLanHttp &&
      (lan(url.hostname) || url.hostname === "127.0.0.1") &&
      url.protocol === "http:"
    )
  )
    throw new HttpError(
      400,
      "Use HTTPS or explicitly allow an HTTP admin address on a trusted private IPv4 network.",
    );
  return { ...input, origin: url.origin };
}

export const proxyReference =
  "https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.17.1/backend/schema/paths/nginx/proxy-hosts/hostID/put.json";
const hosts = "/nginx/proxy-hosts";
type Check = () => Promise<boolean>;
type Preview = NonNullable<NonNullable<ApprovalDto["serverChange"]>["proxy"]>;
export interface ProxyChange {
  preview: Preview;
  id: number;
  fingerprint: string;
  session: ProxySession;
}
const flag = z.union([z.boolean(), z.literal(1), z.literal(0)]).transform(Boolean);
const ProxyRow = z.object({
  id: z.number().int().positive(),
  domain_names: z.array(z.string()).min(1),
  forward_scheme: z.enum(["http", "https"]),
  forward_host: z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,254}$/),
  forward_port: z.number().int().min(1).max(65535),
  certificate_id: z.number().int().nonnegative(),
  ssl_forced: flag,
  enabled: flag,
  hsts_enabled: flag.optional(),
  hsts_subdomains: flag.optional(),
  http2_support: flag.optional(),
  locations: z.array(z.unknown()).nullish(),
  advanced_config: z.string().nullish(),
  meta: z.object({ nginx_online: flag.optional(), nginx_err: z.string().nullish() }).nullish(),
});
function digest(row: Record<string, unknown>, after = false) {
  // Hash unexposed settings including custom locations and access controls. NPM
  // refreshes its runtime status and modification timestamp on a successful PUT.
  const copy = { ...row };
  if (after) {
    delete copy.modified_on;
    delete copy.forward_host;
    const meta = { ...((copy.meta as Record<string, unknown> | undefined) ?? {}) };
    delete meta.nginx_online;
    delete meta.nginx_err;
    copy.meta = meta;
  }
  return createHash("sha256")
    .update(
      JSON.stringify(copy, (_key, value) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
          : value,
      ),
    )
    .digest("hex");
}

async function call(
  origin: string,
  path: string,
  method: "GET" | "POST" | "PUT",
  token?: string,
  body?: object,
): Promise<unknown> {
  try {
    const response = await fetch(`${origin}/api${path}`, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        accept: "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (
      !response.ok ||
      !response.body ||
      !response.headers.get("content-type")?.includes("application/json")
    ) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403)
        throw failure(
          "Nginx Proxy Manager refused access. Check the account's Proxy Hosts permission and reconnect under Access → SSH repairs.",
        );
      throw failure("Check the Nginx Proxy Manager admin address and API availability.");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4_000_000) {
        await reader.cancel();
        throw failure("Proxy Manager returned too much data.");
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw failure(
      "Could not reach the Nginx Proxy Manager API. Check its admin address, TLS and network from Shipmate.",
    );
  }
}

// Only the owner supplies the origin and login. The model receives an exact,
// sanitized match. Never return a token, raw response or an Nginx snippet.
export class ProxySession {
  readonly #token: string;
  private constructor(
    private readonly vault: SecretVault,
    readonly owner: string,
    readonly origin: string,
    readonly container: string,
    readonly expires: number,
    token: string,
  ) {
    this.#token = vault.encrypt(token);
  }

  static async connect(
    vault: SecretVault,
    owner: string,
    input: ReturnType<typeof parseProxyLogin>,
  ) {
    const { origin, container, email, password, code } = input;
    const info = await call(origin, "/", "GET");
    if (
      !z
        .object({ status: z.literal("OK"), version: z.object({ major: z.literal(2) }) })
        .safeParse(info).success
    )
      throw failure("Expected the Nginx Proxy Manager 2.x admin API. Check the admin address.");
    let response = await call(origin, "/tokens", "POST", undefined, {
      identity: email,
      secret: password,
    });
    const challenge = z
      .object({ requires_2fa: z.literal(true), challenge_token: z.string().min(1) })
      .safeParse(response);
    if (challenge.success) {
      if (!code)
        throw failure(
          "This account needs a verification code. Enter it with the password and try again.",
        );
      response = await call(origin, "/tokens/2fa", "POST", undefined, {
        challenge_token: challenge.data.challenge_token,
        code,
      });
    }
    const data = z
      .object({ token: z.string().regex(/^[A-Za-z0-9_.-]{10,8192}$/), expires: z.string() })
      .safeParse(response);
    if (!data.success || !(Date.parse(data.data.expires) > Date.now()))
      throw failure("Proxy Manager did not issue a current session. Sign in again.");
    const session = new ProxySession(
      vault,
      owner,
      origin,
      container,
      Date.parse(data.data.expires),
      data.data.token,
    );
    await session.list();
    return session;
  }
  get available() {
    return this.expires > Date.now();
  }
  info() {
    return {
      origin: this.origin,
      container: this.container,
      expires: new Date(this.expires).toISOString(),
    };
  }
  private api(path: string, body?: { forward_host: string }) {
    if (!this.available) throw failure("Reconnect Nginx Proxy Manager in Access → SSH repairs.");
    return call(this.origin, path, body ? "PUT" : "GET", this.vault.decrypt(this.#token), body);
  }
  private async list() {
    const rows = z
      .array(z.object({ id: z.number().int().positive(), domain_names: z.array(z.string()) }))
      .safeParse(await this.api(hosts));
    if (!rows.success)
      throw failure(
        "The Proxy Hosts list is unavailable. Check the selected Nginx Proxy Manager instance.",
      );
    return rows.data;
  }
  private async lookup(domain: string, allowed: Check) {
    if (!(await allowed())) throw failure("Proxy permission changed.");
    const matches = (await this.list()).filter((row) =>
      row.domain_names.some((n) => n.toLowerCase() === domain),
    );
    const selected = matches[0];
    if (matches.length !== 1 || !selected)
      throw failure(
        "Expected one exact proxy host. Check the domain and account visibility. Wildcards and duplicate matches cannot be edited.",
      );
    if (selected.domain_names.length !== 1)
      throw failure(
        "This proxy host serves multiple domains. Changing it would redirect every alias. Review it in Nginx Proxy Manager.",
      );
    if (!(await allowed())) throw failure("Proxy permission changed.");
    const raw = await this.api(`${hosts}/${selected.id}`);
    const row = ProxyRow.safeParse(raw);
    if (
      !row.success ||
      row.data.id !== selected.id ||
      row.data.domain_names.length !== 1 ||
      row.data.domain_names[0]?.toLowerCase() !== domain ||
      !row.data.enabled
    )
      throw failure(
        "The exact proxy host is disabled, changed or has unsupported settings. Inspect it in Nginx Proxy Manager.",
      );
    const v = row.data;
    if (
      (!v.certificate_id && (v.ssl_forced || v.http2_support)) ||
      (!v.ssl_forced && v.hsts_enabled) ||
      (!v.hsts_enabled && v.hsts_subdomains)
    )
      throw failure(
        "Proxy Manager could reset inconsistent SSL settings. Review this host manually.",
      );
    if (!(await allowed())) throw failure("Proxy permission changed.");
    return { v, raw: raw as Record<string, unknown> };
  }
  async plan(domain: string, destination: string | undefined, allowed: Check) {
    const { v, raw } = await this.lookup(domain, allowed);
    const current = {
      domain,
      from: v.forward_host,
      scheme: v.forward_scheme,
      port: v.forward_port,
      certificateId: v.certificate_id,
      forceSsl: v.ssl_forced,
      locations: v.locations?.length ?? 0,
      advanced: !!v.advanced_config?.trim(),
    };
    if (!destination || destination === v.forward_host)
      return { current, alreadySet: !!destination };
    const change: ProxyChange = {
      preview: { ...current, to: destination },
      id: v.id,
      fingerprint: digest(raw),
      session: this,
    };
    return { change };
  }
  async apply(change: ProxyChange, allowed: Check, dispatch: () => void) {
    const { preview: p, id } = change;
    const before = await this.lookup(p.domain, allowed);
    if (
      change.session !== this ||
      before.v.id !== id ||
      digest(before.raw) !== change.fingerprint ||
      !(await allowed())
    )
      throw failure("The proxy changed. Request a fresh review.");
    dispatch();
    await this.api(`${hosts}/${id}`, { forward_host: p.to });
    const after = await this.lookup(p.domain, allowed);
    if (
      after.v.id !== id ||
      after.v.forward_host !== p.to ||
      digest(after.raw, true) !== digest(before.raw, true) ||
      after.v.meta?.nginx_online === false ||
      after.v.meta?.nginx_err
    )
      throw failure(
        "The proxy update could not be verified. Check Nginx Proxy Manager before taking another action.",
      );
    return {
      outcome: "completed",
      retry: false,
      verified: p,
      next: "Proxy Manager confirmed the destination and unchanged port, SSL and routing settings. Application reachability still needs a separate check.",
    };
  }
}

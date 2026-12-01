import type { HostAppRequest, HostedAppAccess, HostedAppDto } from "@shipmate/core";
import { request } from "../api.js";

const enc = encodeURIComponent;

export const hostedAppsApi = {
  list: (conversationId?: string) =>
    request<{ apps: HostedAppDto[] }>(
      "GET",
      `/api/apps${conversationId ? `?conversationId=${enc(conversationId)}` : ""}`,
    ),
  host: (body: HostAppRequest) => request<{ app: HostedAppDto }>("POST", "/api/apps", body),
  update: (id: string, body: { access?: HostedAppAccess }) =>
    request<{ app: HostedAppDto }>("PATCH", `/api/apps/${enc(id)}`, body),
  remove: (id: string) => request<{ ok: true }>("DELETE", `/api/apps/${enc(id)}`),
};

/**
 * An app's own address, on whatever address Shipmate is open at (behind a reverse proxy too,
 * when it lives under a sub-path).
 */
export function hostedAppUrl(
  slug: string,
  location: Pick<Location, "origin" | "pathname"> = window.location,
): string {
  const base = location.pathname.replace(/[^/]*$/, "");
  return `${location.origin}${base}apps/${enc(slug)}`;
}

export const ACCESS_LABEL: Record<HostedAppAccess, string> = {
  link: "Anyone with the link",
  members: "Only people signed in here",
};

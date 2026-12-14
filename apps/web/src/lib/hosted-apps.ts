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
  update: (id: string, body: { access?: HostedAppAccess; icon?: string | null }) =>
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

/**
 * The app a sign-in address like "#/apps/<slug>" asks for: opening a members-only app while
 * signed out lands on the sign-in page there, which opens the app once signed in.
 */
export function signInAppSlug(hash: string): string | null {
  const m = /^#\/apps\/([a-z0-9-]{1,64})$/.exec(hash);
  return m?.[1] ?? null;
}

import type { BackupDto, BackupSettingsDto } from "@shipmate/core";
import { request } from "../api.js";

export type BackupSettingsUpdate = Partial<{
  hour: number | null;
  timezone: string;
  keep: number;
}>;

const enc = encodeURIComponent;

export const backupsApi = {
  list: () => request<{ backups: BackupDto[]; settings: BackupSettingsDto }>("GET", "/api/backups"),
  create: () => request<{ backup: BackupDto }>("POST", "/api/backups"),
  remove: (name: string) => request<{ ok: true }>("DELETE", `/api/backups/${enc(name)}`),
  restore: (name: string, confirm: string) =>
    request<{ ok: true; restarting: boolean; safety: BackupDto }>(
      "POST",
      `/api/backups/${enc(name)}/restore`,
      { confirm },
    ),
  updateSettings: (body: BackupSettingsUpdate) =>
    request<{ settings: BackupSettingsDto }>("PUT", "/api/backups/settings", body),
};

/** Where the browser downloads a backup (a plain link; the session cookie authorizes it). */
export function backupDownloadUrl(name: string): string {
  return `/api/backups/${enc(name)}`;
}

/** 1536 → "1.5 KB". */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(1)} ${units[i]}`;
}

export const TRIGGER_LABEL: Record<string, string> = {
  manual: "Manual",
  scheduled: "Nightly",
  cli: "CLI",
};

/** This device's IANA time zone. */
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** "3:00 AM" for an hour 0-23, the way this device writes times. */
export function hourLabel(hour: number, minute = 0): string {
  return new Date(2026, 0, 1, hour, minute).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** A saved nightly time as it reads on a clock in `zone` (this device's) today. */
export function nightlyHere(
  saved: { hour: number; timezone: string },
  zone = deviceZone(),
  now = new Date(),
): { hour: number; minute: number } {
  const clock = (timeZone: string) => {
    const [h = 0, m = 0] = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
    })
      .format(now)
      .split(":")
      .map(Number);
    return h * 60 + m;
  };
  const day = 24 * 60;
  const at = (((saved.hour * 60 + clock(zone) - clock(saved.timezone)) % day) + day) % day;
  return { hour: Math.floor(at / 60), minute: at % 60 };
}

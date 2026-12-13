import type { HostDto, HostPlatform } from "./hosts.js";

export interface HostSetup {
  name: string;
  platform: HostPlatform;
  url: string;
  targets: string[];
  changes: boolean;
  apiUrl?: string | undefined;
}

export interface SetupTicket {
  id: string;
  code: string;
  command: string;
  lifetime: number;
}

export interface SetupProgress {
  pending: boolean;
  host: HostDto | null;
}

// Keep this grammar aligned with the Bash connector. Only validated origins can
// enter a generated shell command. Reject URL parser rewrites such as 127.1.
export function validConnectorUrl(url: string) {
  const match = /^(https:\/\/[a-zA-Z0-9.-]+|http:\/\/127\.0\.0\.1)(?::([1-9]\d{0,4}))?$/.exec(url);
  if (!match || url.length > 270 || Number(match[2]) > 65535) return false;
  try {
    const { hostname } = new URL(url);
    return (
      match[1]?.toLowerCase().endsWith(`//${hostname}`) &&
      hostname.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
    );
  } catch {
    return false;
  }
}

export function setupProblem(input: HostSetup) {
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(input.name))
    return "Use a short name like tower. Start with a lowercase letter and use only lowercase letters, digits and hyphens.";
  if (!validConnectorUrl(input.url))
    return "Check the published port (1–65535) or enter a complete HTTPS address without a path.";
  if (
    input.apiUrl !== undefined &&
    (input.platform !== "unraid" ||
      !input.apiUrl.startsWith("https://") ||
      !input.apiUrl.endsWith("/graphql") ||
      !validConnectorUrl(input.apiUrl.slice(0, -8)))
  )
    return "Enter the Unraid HTTPS address, such as https://tower.example.com.";
  if (input.targets.length > 80) return "Select up to 80 workloads.";
  if (new Set(input.targets).size !== input.targets.length) return "List each workload only once.";
  const pattern =
    input.platform === "proxmox"
      ? /^(ct|vm):[1-9]\d{2,8}$/
      : input.platform === "truenas"
        ? /^[a-z][a-z0-9-]{0,62}$/
        : /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/;
  if (!input.targets.every((name) => pattern.test(name)))
    return input.platform === "proxmox"
      ? "Use guest IDs such as vm:101 or ct:100."
      : input.platform === "truenas"
        ? "Use exact app IDs with lowercase letters, numbers and hyphens."
        : "Use exact container names separated by commas. Wildcards and spaces inside names are unsupported.";
  if (input.changes && !input.targets.length)
    return "Choose at least one workload before allowing changes.";
  return null;
}

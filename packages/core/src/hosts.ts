/** Host credentials and agent grants never belong in crew.yaml or exported agents. */
export const HOST_PLATFORMS = ["unraid", "docker", "proxmox", "truenas"] as const;
export type HostPlatform = (typeof HOST_PLATFORMS)[number];
export type HostAccess = "off" | "inspect" | "manage";
export interface HostDto {
  id: string;
  name: string;
  platform: HostPlatform;
  access: HostAccess;
  version: string | null;
  online: boolean;
  lastSeen: string | null;
  targets: string[];
  images: string[];
  diagnostics: boolean;
  changes: boolean;
}

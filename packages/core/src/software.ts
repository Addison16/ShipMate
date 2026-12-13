/** A fixed, reviewed first-party app profile, independent of the host's execution allowlist. */
export interface SoftwareProfile {
  id: string;
  name: string;
  repository: string;
  aliases?: string[];
  port: number;
  description: string;
  /** Can generate a new Unraid user template after all evidence checks pass. */
  template: boolean;
  /** This vendor's versioned releases can be queried directly. */
  releases: boolean;
}

export interface SoftwareRequest {
  app: string;
  /** Name for a new installation, or the exact name of an existing workload to review. */
  target?: string;
  hostPort?: number;
  /** A numeric release version. Omit to check the vendor's current stable release. */
  version?: string;
}

export interface SoftwarePlan {
  profile: SoftwareProfile;
  target: string;
  mode: "install" | "update";
  /** Absent for a new installation or when the connector cannot report the image. */
  installedImage?: string;
  /** Derived from a numeric image tag and never treated as runtime proof. */
  installedVersion?: string;
  /** An upstream release verified for the selected profile. */
  version?: string;
  /** Suggested image, not a claim that the tag is available on this architecture. */
  image?: string;
  comparison: "new" | "newer" | "same" | "older" | "unknown";
  hostPort: number;
  containerPort: number;
  portStatus: "conflict" | "in-use-by-target" | "not-reported" | "no-conflict-seen";
  mounts: { host: string; container: string }[];
  /** Fixed first-party sources only. Excerpts are untrusted plain text. */
  sources: { label: string; url: string; verified: boolean; excerpt?: string }[];
  warnings: string[];
  steps: string[];
  /** A reviewable draft for a new install only, never applied by this request. */
  templateXml?: string;
}

import type { SecretVault } from "@shipmate/providers";
import ssh2 from "ssh2";
import { z } from "zod";
import { HttpError } from "../auth.js";

// A dedicated key per pairing. No system SSH config, password, agent, forwarding,
// PTY or variable SSH exec string. The opt-in terminal job goes over stdin.
// Always compare the complete binary host key.
export const SshEndpoint = z
  .object({
    host: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/),
    port: z.number().int().min(1).max(65535),
    username: z
      .string()
      .trim()
      .regex(/^[a-z_][a-z0-9_-]{0,31}$/),
    hostKey: z
      .string()
      .trim()
      .max(512)
      .regex(/^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}(?: [^\r\n]*)?$/)
      .transform((s) => s.split(" ")[1] as string),
  })
  .strict();
type Endpoint = z.infer<typeof SshEndpoint>;
export type SshKey = { publicKey: string; encrypted: string };
export type SshConnection = SshKey & { endpoint: Endpoint };
export function sshKey(vault: SecretVault): SshKey {
  const pair = ssh2.utils.generateKeyPairSync("ed25519");
  return { publicKey: pair.public.trim(), encrypted: vault.encrypt(pair.private) };
}

const name = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/);
export const Field = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/)
  .refine(
    (k) =>
      !/(pass|secret|token|key|auth|credential|cookie|session|private|cert|command|script|exec|shell|hook|url|path|plugin|proto|constructor)/i.test(
        k,
      ),
  );
export const Value = z.union([
  z.boolean(),
  z.number().int().min(-2147483648).max(2147483647),
  z.string().regex(/^[A-Za-z0-9._ -]{1,64}$/),
]);
export const Settings = z
  .array(
    z.object({
      target: name,
      file: name,
      field: Field,
      value: Value,
      digest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  )
  .max(80);
export const Discovery = z.object({
  containers: z.array(name).max(2000),
  // Older connectors support discovery without editing their local configuration.
  workloads: z
    .object({
      configured: z.number().int().min(0).max(80),
      canManage: z.boolean(),
      logs: z.boolean(),
    })
    .optional(),
});
export const WorkloadSelection = z
  .object({
    binding: z.string().regex(/^[a-f0-9]{64}$/),
    mode: z.enum(["monitor", "manage"]),
    names: z
      .array(name)
      .max(80)
      .refine((names) => new Set(names).size === names.length),
  })
  .strict();
type Query =
  | { kind: "addWorkloads"; policy: string; names: string[]; expires: number }
  | { kind: "check" | "discover" | "settings" | "inventory" | "disks" | "overview"; policy: string }
  | { kind: "smart"; policy: string; device: string }
  | { kind: "change" | "terminal" | "script"; policy: string; job: object };
const failed = () =>
  new HttpError(
    409,
    "SSH check failed. Verify the address, host key, restricted login and updated connector on this server.",
  );

export function sshRequest(
  vault: SecretVault,
  connection: SshConnection,
  query: Query,
  authorize?: () => Promise<boolean>,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const client = new ssh2.Client();
    let done = false;
    const finish = (result?: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      client.destroy();
      if (result === undefined) reject(failed());
      else resolve(result);
    };
    const timer = setTimeout(
      () => finish(),
      query.kind === "change"
        ? 125000
        : query.kind === "script"
          ? 150000
          : query.kind === "terminal"
            ? 75000
            : query.kind === "overview"
              ? 50000
              : 25000,
    );
    timer.unref();
    const { host, port, username, hostKey } = connection.endpoint;
    client
      .on("error", () => finish())
      .on("close", () => finish())
      .once("ready", () => {
        client.exec("shipmate-repair", (error, stream) => {
          if (error || done) return finish();
          let output = "";
          stream.on("error", () => finish());
          stream.stderr.on("error", () => finish()).resume();
          stream
            .on("data", (chunk: Buffer) => {
              output += chunk.toString("utf8");
              if (output.length > 160_000) finish();
            })
            .on("close", (code: number) => {
              if (done || code !== 0) return finish();
              try {
                const response = JSON.parse(output);
                if (response.policy !== query.policy || response.kind !== query.kind)
                  return finish();
                finish(response.data);
              } catch {
                finish();
              }
            });
          // Re-check permissions after the handshake, immediately before sending the job.
          const send = async () => {
            if (authorize && !(await authorize())) return finish();
            if (!done) stream.end(`${JSON.stringify(query)}\n`);
          };
          void send().catch(() => finish());
        });
      });
    try {
      client.connect({
        host,
        port,
        username,
        privateKey: vault.decrypt(connection.encrypted),
        algorithms: { serverHostKey: ["ssh-ed25519"] },
        readyTimeout: 8000,
        hostVerifier: (raw: Buffer) => raw.equals(Buffer.from(hostKey, "base64")),
      });
    } catch {
      finish();
    }
  });
}

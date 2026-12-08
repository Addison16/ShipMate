import type { SbxStatusDto } from "@shipmate/core";
import { DOCKER_SANDBOXES, type SandboxIsolationCheckDto } from "@shipmate/core";
import { type ReactNode, useEffect, useState } from "react";
import { errorMessage } from "../api.js";
import { useThemeText } from "../appearance.js";
import { useUser } from "../auth.js";
import { isolationResult, sandboxApi } from "../lib/sandbox.js";
import { useResource } from "../lib/useResource.js";
import { Badge, Button, Card, ErrorText, Notice, SelectField, TextField } from "./ui.js";

const GUIDE = "https://github.com/Addison16/ShipMate/blob/main/docs/vm-sandboxes.md";
const DOCKER_TOKENS = "https://app.docker.com/";
const DOCKER_TOKEN_DOCS = "https://docs.docker.com/security/access-tokens/personal-access-tokens/";
const SBX_GUIDE = `${GUIDE}#docker-sandboxes-sbx-experimental`;
const OTHER = "\u0000other";

/** Settings → Sandbox → Isolation (owner only): normal containers or a VM per sandbox. */
export function SandboxIsolation() {
  const user = useUser();
  if (user.role !== "owner") return null;
  return <SandboxIsolationCard />;
}

function SandboxIsolationCard() {
  const current = useResource(() => sandboxApi.isolation().then((r) => r.isolation));
  const t = useThemeText();
  const [pick, setPick] = useState<string>("");
  const [other, setOther] = useState("");
  const [fallback, setFallback] = useState(true);
  const [sbxUser, setSbxUser] = useState("");
  const [sbxToken, setSbxToken] = useState("");
  const [sbxPolicy, setSbxPolicy] = useState<"balanced" | "allow-all">("balanced");
  const [check, setCheck] = useState<SandboxIsolationCheckDto | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const d = current.data;
  useEffect(() => {
    if (!d) return;
    setPick(d.runtime ?? "");
    setFallback(d.fallback);
    setSbxUser(d.sbx.username ?? "");
    setSbxPolicy(d.sbx.policy);
    setSbxToken("");
  }, [d]);

  const runtime = pick === OTHER ? other.trim() || null : pick || null;
  const touch = () => {
    setSaved(false);
    setCheck(null);
    setError(null);
  };

  async function run(kind: "save" | "test") {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "save") {
        current.setData(
          (
            await sandboxApi.setIsolation({
              runtime,
              fallback,
              ...(runtime === DOCKER_SANDBOXES
                ? {
                    sbxUsername: sbxUser.trim(),
                    sbxPolicy,
                    ...(sbxToken.trim() ? { sbxToken: sbxToken.trim() } : {}),
                  }
                : {}),
            })
          ).isolation,
        );
        setSaved(true);
      } else {
        setCheck((await sandboxApi.testIsolation(runtime)).check);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const choices = [
    { value: "", label: "Normal container", note: "Fast. Shares the server's kernel." },
    ...(d?.available ?? []).map((r) => ({
      value: r.name,
      label: r.label,
      note:
        r.kind === "vm"
          ? "Each sandbox gets its own small VM and kernel."
          : r.kind === "gvisor"
            ? "Each sandbox gets its own sandboxed kernel."
            : `Runtime "${r.name}" on your server.`,
    })),
    {
      value: DOCKER_SANDBOXES,
      label: "Docker Sandboxes (microVM)",
      note: "Experimental. Docker's own microVM per sandbox.",
    },
  ];
  const hasVm = (d?.available ?? []).some((r) => r.kind === "vm");

  return (
    <Card>
      <div className="mb-1 flex items-center gap-2">
        <h2 className="font-semibold">Isolation</h2>
        {d && (
          <Badge tone={d.runtime ? "ok" : "neutral"}>
            {d.runtime === DOCKER_SANDBOXES ? "Docker Sandboxes" : (d.runtime ?? "normal")}
          </Badge>
        )}
      </div>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        {t("Run each sandbox in its own small VM for a stronger wall around crew code.")}
      </p>
      <ErrorText>{current.error}</ErrorText>
      {d && (
        <div className="space-y-4">
          {d.lastFallback && (
            <Notice>
              {d.lastFallback.project} used a normal container: {d.lastFallback.reason}
            </Notice>
          )}
          <fieldset className="space-y-2">
            <legend className="sr-only">Sandbox isolation</legend>
            {choices.map((c) => (
              <label
                key={c.value || "normal"}
                className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-slate-200 px-3 py-2 has-[:checked]:border-accent-600 dark:border-slate-700"
              >
                <input
                  type="radio"
                  name="isolation"
                  className="mt-1 size-4 accent-accent-700"
                  checked={pick === c.value}
                  onChange={() => {
                    setPick(c.value);
                    touch();
                  }}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{c.label}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">{c.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {pick === DOCKER_SANDBOXES && (
            <SbxPanel
              status={d.sbx}
              user={sbxUser}
              token={sbxToken}
              policy={sbxPolicy}
              onUser={(v) => {
                setSbxUser(v);
                touch();
              }}
              onToken={(v) => {
                setSbxToken(v);
                touch();
              }}
              onPolicy={(v) => {
                setSbxPolicy(v);
                touch();
              }}
            />
          )}
          {!hasVm && pick !== DOCKER_SANDBOXES && (
            <p className="text-sm text-slate-600 dark:text-slate-300">
              No VM runtime found on your server.{" "}
              <a
                className="text-accent-700 underline dark:text-accent-300"
                href={GUIDE}
                target="_blank"
                rel="noreferrer"
              >
                How to add one
              </a>
              .
            </p>
          )}
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-accent-700"
              checked={fallback}
              onChange={(e) => {
                setFallback(e.target.checked);
                touch();
              }}
            />
            If the VM can't start, use a normal container
          </label>
          <details className="text-sm text-slate-600 dark:text-slate-400">
            <summary className="cursor-pointer">More details</summary>
            <div className="mt-2 space-y-3">
              <p>
                VM choices use a container runtime on the Docker host, such as Kata Containers.
                Docker Sandboxes is separate and experimental.{" "}
                <a
                  className="text-accent-700 underline dark:text-accent-300"
                  href={GUIDE}
                  target="_blank"
                  rel="noreferrer"
                >
                  Guide
                </a>
              </p>
              <p>Changing this rebuilds each sandbox on its next command. Project files stay.</p>
              <label className="flex items-center gap-3">
                <input
                  type="radio"
                  name="isolation"
                  className="size-4 accent-accent-700"
                  checked={pick === OTHER}
                  onChange={() => {
                    setPick(OTHER);
                    touch();
                  }}
                />
                Another runtime by name
              </label>
              {pick === OTHER && (
                <TextField
                  label="Runtime name"
                  placeholder="io.containerd.kata.v2"
                  spellCheck={false}
                  autoComplete="off"
                  value={other}
                  onChange={(e) => {
                    setOther(e.target.value);
                    touch();
                  }}
                />
              )}
            </div>
          </details>
          {check && (
            <p
              role="status"
              className={
                check.ok && (check.ownKernel || !check.runtime)
                  ? "rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100"
                  : "rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100"
              }
            >
              {isolationResult(check)}
            </p>
          )}
          <ErrorText>{error}</ErrorText>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" disabled={busy !== null} onClick={() => void run("save")}>
              {busy === "save" ? "Saving…" : "Save"}
            </Button>
            <Button disabled={busy !== null} onClick={() => void run("test")}>
              {busy === "test" ? "Testing…" : "Test"}
            </Button>
            {saved && <span className="text-sm text-emerald-700 dark:text-emerald-300">Saved</span>}
          </div>
        </div>
      )}
    </Card>
  );
}

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-2">
      <span
        aria-hidden
        className={
          ok ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"
        }
      >
        {ok ? "✓" : "!"}
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** Docker Sandboxes: experimental warning, what is missing, and the Docker sign-in. */
function SbxPanel(p: {
  status: SbxStatusDto;
  user: string;
  token: string;
  policy: "balanced" | "allow-all";
  onUser: (v: string) => void;
  onToken: (v: string) => void;
  onPolicy: (v: "balanced" | "allow-all") => void;
}) {
  const s = p.status;
  return (
    <div className="space-y-3 rounded-md border border-slate-200 p-3 dark:border-slate-700">
      <p
        role="note"
        className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100"
      >
        <strong>Experimental.</strong> Docker supports this on Ubuntu 24.04+ only, so it may not
        work on Unraid. If it fails, a normal container is used.
      </p>
      <ul className="space-y-1 text-sm">
        <Check ok={s.installed}>
          {s.installed ? (
            `Installed${s.version ? ` (${s.version.replace(/^sbx version /, "")})` : ""}`
          ) : (
            <>
              Not installed. Run:
              <code className="mt-1 block overflow-x-auto whitespace-nowrap font-mono text-xs">
                docker exec -it shipmate install-sbx
              </code>
            </>
          )}
        </Check>
        <Check ok={s.kvm}>
          {s.kvm ? (
            "KVM is available"
          ) : (
            <>
              No KVM. Add <code className="font-mono text-xs">--device /dev/kvm</code> to the
              container
            </>
          )}
        </Check>
        <Check ok={s.hasToken}>{s.hasToken ? `Signed in as ${s.username}` : "Sign in below"}</Check>
      </ul>
      <TextField
        label="Docker account name"
        autoComplete="off"
        spellCheck={false}
        value={p.user}
        onChange={(e) => p.onUser(e.target.value)}
      />
      <TextField
        label="Personal access token"
        type="password"
        autoComplete="off"
        placeholder={s.hasToken ? "Saved. Type to replace" : "dckr_pat_…"}
        value={p.token}
        onChange={(e) => p.onToken(e.target.value)}
      />
      <details className="text-sm text-slate-600 dark:text-slate-400">
        <summary className="cursor-pointer">How do I get a token?</summary>
        <p className="mt-2">Works the same on any computer or phone, in a web browser:</p>
        <ol className="mt-1 list-decimal space-y-1 pl-5">
          <li>
            Sign in at{" "}
            <a
              className="text-accent-700 underline dark:text-accent-300"
              href={DOCKER_TOKENS}
              target="_blank"
              rel="noreferrer"
            >
              app.docker.com
            </a>{" "}
            (free account is fine).
          </li>
          <li>Your picture (top right) → Account settings → Personal access tokens.</li>
          <li>
            Generate new token. Name it "Shipmate", keep the read-only default, and tick Sandboxes
            access if it's offered.
          </li>
          <li>Copy the token (starts with dckr_pat_) and paste it above. Docker shows it once.</li>
        </ol>
        <p className="mt-1">
          Your account name is the Docker ID shown on that page.{" "}
          <a
            className="text-accent-700 underline dark:text-accent-300"
            href={DOCKER_TOKEN_DOCS}
            target="_blank"
            rel="noreferrer"
          >
            Docker's guide
          </a>
        </p>
      </details>
      <SelectField
        label="Internet from sandboxes"
        value={p.policy}
        onChange={(e) => p.onPolicy(e.target.value as "balanced" | "allow-all")}
      >
        <option value="balanced">Common sites only</option>
        <option value="allow-all">Allow everything</option>
      </SelectField>
      <details className="text-sm text-slate-600 dark:text-slate-400">
        <summary className="cursor-pointer">More details</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            Each project gets its own microVM with its own kernel, made by Docker's{" "}
            <code className="font-mono text-xs">sbx</code> tool inside Shipmate.
          </li>
          <li>Docker requires a Docker account. Your token is stored encrypted.</li>
          <li>
            "Common sites only" is Docker's Balanced rules: package managers, code hosts and AI
            services.
          </li>
          <li>Docker's usage data is turned off.</li>
          <li>
            <a
              className="text-accent-700 underline dark:text-accent-300"
              href={SBX_GUIDE}
              target="_blank"
              rel="noreferrer"
            >
              Setup guide and limits
            </a>
          </li>
        </ul>
      </details>
    </div>
  );
}

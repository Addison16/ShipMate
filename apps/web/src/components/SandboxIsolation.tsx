import type { SandboxIsolationCheckDto } from "@shipmate/core";
import { useEffect, useState } from "react";
import { errorMessage } from "../api.js";
import { useThemeText } from "../appearance.js";
import { useUser } from "../auth.js";
import { isolationResult, sandboxApi } from "../lib/sandbox.js";
import { useResource } from "../lib/useResource.js";
import { Badge, Button, Card, ErrorText, Notice, TextField } from "./ui.js";

const GUIDE = "https://github.com/Addison16/ShipMate/blob/main/docs/vm-sandboxes.md";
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
  const [check, setCheck] = useState<SandboxIsolationCheckDto | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const d = current.data;
  useEffect(() => {
    if (!d) return;
    setPick(d.runtime ?? "");
    setFallback(d.fallback);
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
        current.setData((await sandboxApi.setIsolation({ runtime, fallback })).isolation);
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
  ];
  const hasVm = (d?.available ?? []).some((r) => r.kind === "vm");

  return (
    <Card>
      <div className="mb-1 flex items-center gap-2">
        <h2 className="font-semibold">Isolation</h2>
        {d && <Badge tone={d.runtime ? "ok" : "neutral"}>{d.runtime ?? "normal"}</Badge>}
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
          {!hasVm && (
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
                Uses a container runtime on the Docker host, such as Kata Containers. Docker
                Sandboxes (sbx) isn't used: Docker supports it only on Ubuntu, not Unraid.{" "}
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

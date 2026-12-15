import type { runbook, ServerDetail, ServerFinding, ServerWorkload } from "@shipmate/core";
import { useState } from "react";
import { api, errorMessage, request } from "../api.js";
import { useResource } from "../lib/useResource.js";
import { href, navigate } from "../router.js";
import { setDraft } from "./CrewChat.js";
import { Button, ErrorText, Muted, SelectField } from "./ui.js";

type Props = { host: ServerDetail; finding: ServerFinding };
interface Investigation {
  previous: {
    opened: string;
    cleared: string;
    repairs: { at: string; summary: string; outcome: string | null; detail: string | null }[];
  }[];
  workload?: ServerWorkload;
  runbook: ReturnType<typeof runbook>;
}
export function Investigate(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Close investigation" : "Investigate with AI"}
      </Button>
      {open && <Review {...props} />}
    </div>
  );
}
function Review({ host, finding }: Props) {
  const { code, target } = finding;
  const query = new URLSearchParams({ code, target });
  const path = `/api/servers/${host.id}/investigate?${query}`;
  const { data, error, loading } = useResource(
    () => request<Investigation>("GET", path),
    [path],
    15000,
  );
  const [choice, setChoice] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const slug = host.agents.find((a) => a.slug === choice)?.slug ?? host.agents[0]?.slug;
  const canRepair =
    host.online &&
    host.changes &&
    host.agents.some((a) => a.slug === slug && a.access === "manage") &&
    !host.protectedTargets.includes(target);
  async function chat(repair = false) {
    if (!slug) return;
    setBusy(true);
    setProblem("");
    try {
      const { conversation } = await api.createConversation(
        slug === "captain" ? { kind: "bridge" } : { kind: "direct", crewSlug: slug, reuse: false },
      );
      setDraft(
        conversation.id,
        (repair && canRepair ? "Review a repair. " : "Read-only investigation for this request. ") +
          "Call server_status with " +
          JSON.stringify({ host: host.name, target, code }) +
          ". Follow the returned checklist. Compare current evidence with past outcomes and official sources. Explain likely causes, confidence, one safe next check and how to verify recovery. If stale or unavailable, say what is unknown. " +
          (repair && canRepair
            ? "If supported by fresh evidence, propose one specific repair, explain the impact and request my one-time approval through server_apply. Stop if the cause or target is uncertain."
            : "Do not plan or apply changes during this inspection."),
      );
      navigate(`/bridge/${conversation.id}`);
    } catch (e) {
      setProblem(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 space-y-3 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-950/50">
      <ErrorText>{error ?? problem}</ErrorText>
      {loading && <Muted>Checking evidence and history…</Muted>}
      {data && !error && (
        <>
          {data.workload && (
            <p>
              <strong>Workload</strong> ·{" "}
              {[
                data.workload.state,
                data.workload.health,
                data.workload.image,
                ...(data.workload.symptoms ?? []),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          <p>
            <strong>Inspect</strong> · {data.runbook.inspect}
          </p>
          <p>
            <strong>Verify</strong> · {data.runbook.verify}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {data.runbook.links.map((l) => (
              <a
                href={l.url}
                key={l.url}
                className="text-accent-700 underline dark:text-accent-300"
                target="_blank"
                rel="noreferrer"
              >
                {l.label} ↗
              </a>
            ))}
          </div>
          <details>
            <summary className="cursor-pointer font-medium">
              Similar past issues ({data.previous.length})
            </summary>
            <Muted>
              Up to four recoveries on this server. Private notes stay here. A recovery does not
              establish which action helped.
            </Muted>
            {data.previous.map((i) => (
              <div className="mt-2 border-l-2 border-slate-300 pl-3" key={i.opened}>
                <p>
                  {new Date(i.opened).toLocaleString()} → {new Date(i.cleared).toLocaleString()}
                </p>
                {!i.repairs.length && <Muted>No linked repairs</Muted>}
                {i.repairs.map((r) => (
                  <p key={r.at}>{[r.summary, r.outcome, r.detail].filter(Boolean).join(" · ")}</p>
                ))}
              </div>
            ))}
          </details>
          {slug ? (
            <div className="space-y-2">
              <SelectField
                label="Investigating agent"
                value={slug}
                onChange={(e) => setChoice(e.target.value)}
              >
                {host.agents.map((a) => (
                  <option key={a.slug} value={a.slug}>
                    {a.name} · {a.access}
                  </option>
                ))}
              </SelectField>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  className="min-h-11"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void chat()}
                >
                  Open read-only request in chat
                </Button>
                {canRepair && (
                  <Button
                    size="sm"
                    className="min-h-11"
                    disabled={busy}
                    onClick={() => void chat(true)}
                  >
                    Review a repair in chat
                  </Button>
                )}
              </div>
              <Muted>
                Review the draft and send it to start. The agent looks up fresh evidence with its
                own permissions.{" "}
                {canRepair &&
                  "You can request a repair after an inspection in the same chat. Each change requires a separate approval."}
              </Muted>
            </div>
          ) : (
            <a className="underline" href={href("/crew/captain/settings")}>
              Grant Inspect access to an agent first
            </a>
          )}
        </>
      )}
    </div>
  );
}

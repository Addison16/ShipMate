import type { AuditEventDto } from "@shipmate/core";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../api.js";
import { useCrewName, useThemeText } from "../appearance.js";
import { isAdmin, useUser } from "../auth.js";
import {
  Badge,
  Button,
  ErrorText,
  Muted,
  Page,
  PageHeader,
  SelectField,
  Table,
  td,
  th,
} from "../components/ui.js";
import { useResource } from "../lib/useResource.js";

const PAGE = 50;

function decisionTone(d: string): "ok" | "danger" | "warn" | "accent" | "neutral" {
  switch (d) {
    case "approved":
    case "always":
      return "ok";
    case "denied":
    case "blocked":
      return "danger";
    case "auto":
      return "neutral";
    default:
      return "warn";
  }
}

function formatStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function AuditPage() {
  const user = useUser();
  const t = useThemeText();
  const crewName = useCrewName();
  const admin = isAdmin(user);
  const crew = useResource(() => api.listCrew(true).then((r) => r.crew));
  const users = useResource(
    () => (admin ? api.listUsers().then((r) => r.users) : Promise.resolve([])),
    [admin],
  );
  const [crewFilter, setCrewFilter] = useState("");
  const [userFilter, setUserFilter] = useState("");
  const [lookups, setLookups] = useState(false);
  const [events, setEvents] = useState<AuditEventDto[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const seq = useRef(0);

  async function load(before?: string) {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const { events: page } = await api.audit({
        crew: crewFilter || undefined,
        user: admin ? userFilter || undefined : undefined,
        before,
        lookups: lookups ? "show" : "hide",
        limit: PAGE,
      });
      if (mine !== seq.current) return;
      setEvents((prev) => (before ? [...prev, ...page] : page));
      setMore(page.length >= PAGE);
    } catch (err) {
      if (mine === seq.current) setError(errorMessage(err));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload from the top when filters change
  useEffect(() => {
    setEvents([]);
    void load();
  }, [crewFilter, userFilter, lookups]);

  const last = events[events.length - 1];

  return (
    <Page wide>
      <PageHeader
        icon="audit"
        title="Audit"
        description={
          admin
            ? "Every tool call and approval, newest first."
            : "Your tool calls and approvals, newest first."
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <SelectField
          label={t("Crew member")}
          value={crewFilter}
          onChange={(e) => setCrewFilter(e.target.value)}
        >
          <option value="">{t("All Crew")}</option>
          {crew.data?.map((c) => (
            <option key={c.slug} value={c.slug}>
              {crewName(c.name)}
            </option>
          ))}
        </SelectField>
        {admin && (
          <SelectField
            label="Person"
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
          >
            <option value="">Everyone</option>
            {users.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName}
              </option>
            ))}
          </SelectField>
        )}
      </div>
      <label className="mb-4 flex min-h-9 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={lookups}
          onChange={(e) => setLookups(e.target.checked)}
          className="size-4"
        />
        {t("Show crew members checking their own memory")}
      </label>
      <ErrorText>{error}</ErrorText>
      {!loading && events.length === 0 && !error && <Muted>Nothing logged yet.</Muted>}
      {events.length > 0 && (
        <>
          {/* Phones: one card per entry, so nothing is cut off at the side. */}
          <ul className="space-y-2 sm:hidden">
            {events.map((e) => (
              <li
                key={e.id}
                className="rounded-lg border border-slate-200 bg-white p-3 text-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-mono text-xs break-words">{e.action}</span>
                  {e.decision && <Badge tone={decisionTone(e.decision)}>{e.decision}</Badge>}
                </div>
                {e.summary && <p className="mt-1 break-words">{e.summary}</p>}
                <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
                  {[
                    e.user && (e.user.id === user.id ? "You" : e.user.name),
                    e.crew && crewName(e.crew.name),
                    formatStamp(e.createdAt),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
            <Table>
              <thead>
                <tr>
                  <th className={th}>Time</th>
                  <th className={th}>Person</th>
                  <th className={th}>{t("Crew member")}</th>
                  <th className={th}>Action</th>
                  <th className={th}>Summary</th>
                  <th className={th}>Decision</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} className="align-top">
                    <td className={`${td} whitespace-nowrap text-slate-600 dark:text-slate-300`}>
                      <time dateTime={e.createdAt}>{formatStamp(e.createdAt)}</time>
                    </td>
                    <td className={`${td} whitespace-nowrap`}>
                      {e.user ? (e.user.id === user.id ? "You" : e.user.name) : "—"}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>
                      {e.crew ? crewName(e.crew.name) : "—"}
                    </td>
                    <td className={`${td} font-mono text-xs whitespace-nowrap`}>{e.action}</td>
                    <td className={`${td} min-w-[16rem] break-words`}>{e.summary}</td>
                    <td className={td}>
                      {e.decision ? (
                        <Badge tone={decisionTone(e.decision)}>{e.decision}</Badge>
                      ) : (
                        <span className="text-slate-500 dark:text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </>
      )}
      {loading && <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Loading…</p>}
      {more && !loading && last && (
        <div className="mt-4 flex justify-center">
          <Button onClick={() => void load(last.createdAt)}>Load more</Button>
        </div>
      )}
    </Page>
  );
}

import type { OpenRouterModelDto, OpenRouterResponse, OpenRouterSpendRow } from "@shipmate/core";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { api, errorMessage } from "../api.js";
import { useUser } from "../auth.js";
import {
  Badge,
  Button,
  Card,
  cx,
  ErrorText,
  focusRing,
  Loading,
  Notice,
  Page,
  PageHeader,
  SelectField,
  TextField,
} from "../components/ui.js";
import { formatCost } from "../lib/format.js";
import {
  contextLabel,
  filterModels,
  type ModelFilter,
  type ModelSort,
  openrouterApi,
  perMillion,
} from "../lib/openrouter.js";
import { useResource } from "../lib/useResource.js";

const SHOWN = 40;

/** A plain bar: how much of something is used. */
function Meter({ share }: { share: number }) {
  const pct = Math.max(0, Math.min(1, share));
  return (
    <div
      className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"
      aria-hidden="true"
    >
      <div
        className={cx(
          "h-full rounded-full",
          pct >= 1
            ? "bg-red-600 dark:bg-red-500"
            : pct >= 0.8
              ? "bg-amber-500 dark:bg-amber-400"
              : "bg-emerald-600 dark:bg-emerald-500",
        )}
        style={{ width: `${Math.max(2, pct * 100)}%` }}
      />
    </div>
  );
}

function Details({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cx(
          "text-xs font-medium text-accent-700 hover:underline dark:text-accent-300",
          focusRing,
        )}
      >
        {open ? "Hide details" : "More details"}
      </button>
      {open && (
        <div className="mt-1.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
          {children}
        </div>
      )}
    </div>
  );
}

const link = "font-medium text-accent-700 underline dark:text-accent-300";

/** Settings → OpenRouter: balance, spend, a monthly limit and which models to offer. */
export function OpenRouterPage() {
  const user = useUser();
  const owner = user.role === "owner";
  const res = useResource(() => openrouterApi.status());
  const data = res.data;

  return (
    <Page>
      <PageHeader
        icon="cost"
        title="OpenRouter"
        description="Balance, spending, limits and models in one place."
      />
      <div className="space-y-5">
        <ErrorText>{res.error}</ErrorText>
        {!data && !res.error && <Loading />}
        {data && !data.configured && (
          <AddKey data={data} owner={owner} onDone={() => void res.reload()} />
        )}
        {data?.configured && (
          <>
            <div className="grid gap-5 sm:grid-cols-2">
              <Balance data={data} owner={owner} onChange={res.setData} />
              <KeyCard data={data} />
            </div>
            <Budget data={data} owner={owner} onChange={res.setData} />
            <Spend spend={data.spend} />
            <Models data={data} owner={owner} onChange={res.setData} />
          </>
        )}
      </div>
    </Page>
  );
}

function AddKey({
  data,
  owner,
  onDone,
}: {
  data: OpenRouterResponse;
  owner: boolean;
  onDone: () => void;
}) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (data.providerId) {
        await api.updateProvider(data.providerId, { apiKey: key.trim(), enabled: true });
      } else {
        await api.createProvider({ kind: "openrouter", apiKey: key.trim() });
      }
      setKey("");
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  return (
    <Card>
      <h2 className="font-semibold">Add your OpenRouter key</h2>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        One key runs hundreds of models. Make one at{" "}
        <a
          className={link}
          href="https://openrouter.ai/settings/keys"
          target="_blank"
          rel="noreferrer"
        >
          openrouter.ai/settings/keys
        </a>
        .
      </p>
      {owner ? (
        <form onSubmit={save} className="mt-3 flex flex-wrap items-end gap-3">
          <TextField
            className="min-w-0 flex-1 basis-56"
            label="API key"
            type="password"
            autoComplete="off"
            placeholder="sk-or-v1-…"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <Button type="submit" variant="primary" disabled={busy || !key.trim()}>
            {busy ? "Saving…" : "Save key"}
          </Button>
        </form>
      ) : (
        <p className="mt-2 text-sm">Ask the owner to add one.</p>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

function Balance({
  data,
  owner,
  onChange,
}: {
  data: OpenRouterResponse;
  owner: boolean;
  onChange: (d: OpenRouterResponse) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(value: string) {
    setBusy(true);
    setError(null);
    try {
      onChange(await openrouterApi.save({ managementKey: value }));
      setKey("");
      setAdding(false);
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  const c = data.credits;
  return (
    <Card>
      <h2 className="text-sm font-medium text-slate-500 dark:text-slate-400">Credits left</h2>
      {c ? (
        <>
          <p className="mt-1 text-3xl font-semibold tabular-nums">{formatCost(c.leftMicroUsd)}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {formatCost(c.usedMicroUsd)} used of {formatCost(c.totalMicroUsd)} bought
          </p>
          {c.totalMicroUsd > 0 && <Meter share={c.usedMicroUsd / c.totalMicroUsd} />}
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              className={cx(
                "inline-flex items-center rounded-md bg-accent-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-accent-800 dark:bg-accent-600",
                focusRing,
              )}
              href="https://openrouter.ai/settings/credits"
              target="_blank"
              rel="noreferrer"
            >
              Add credits
            </a>
            {owner && (
              <Button disabled={busy} onClick={() => void save("")}>
                Remove balance key
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm">
            {data.creditsError ??
              (data.hasManagementKey ? "Not known yet." : "Add a management key to see it.")}
          </p>
          {owner && !adding && (
            <Button className="mt-3" onClick={() => setAdding(true)}>
              {data.hasManagementKey ? "Change management key" : "Add management key"}
            </Button>
          )}
          {owner && adding && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void save(key.trim());
              }}
              className="mt-3 space-y-2"
            >
              <TextField
                label="Management key"
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              <div className="flex gap-2">
                <Button type="submit" variant="primary" disabled={busy || !key.trim()}>
                  {busy ? "Saving…" : "Save"}
                </Button>
                <Button onClick={() => setAdding(false)}>Cancel</Button>
              </div>
            </form>
          )}
          <Details>
            <p>
              OpenRouter only shares the account balance with a management key. Make one at{" "}
              <a
                className={link}
                href="https://openrouter.ai/settings/management-keys"
                target="_blank"
                rel="noreferrer"
              >
                openrouter.ai/settings/management-keys
              </a>
              . It can't run models, and Shipmate only uses it to read the balance.
            </p>
            <p>It is kept encrypted, like your other keys.</p>
          </Details>
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

function KeyCard({ data }: { data: OpenRouterResponse }) {
  const k = data.key;
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-slate-500 dark:text-slate-400">
          This month on OpenRouter
        </h2>
        {k?.freeTier && <Badge tone="warn">Free tier</Badge>}
      </div>
      {k ? (
        <>
          <p className="mt-1 text-3xl font-semibold tabular-nums">
            {formatCost(k.usedMonthMicroUsd)}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Today {formatCost(k.usedTodayMicroUsd)} · this week {formatCost(k.usedWeekMicroUsd)}
          </p>
          {k.limitMicroUsd !== null ? (
            <div className="mt-3 text-xs">
              <div className="flex justify-between gap-2">
                <span className="font-medium">Key limit</span>
                <span className="tabular-nums text-slate-500 dark:text-slate-400">
                  {formatCost(k.remainingMicroUsd ?? 0)} left of {formatCost(k.limitMicroUsd)}
                  {k.limitReset ? ` · resets ${k.limitReset}` : ""}
                </span>
              </div>
              {k.limitMicroUsd > 0 && (
                <Meter share={1 - (k.remainingMicroUsd ?? 0) / k.limitMicroUsd} />
              )}
            </div>
          ) : (
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
              This key has no limit on OpenRouter.
            </p>
          )}
          <a
            className={cx("mt-3 inline-block text-xs", link)}
            href="https://openrouter.ai/settings/keys"
            target="_blank"
            rel="noreferrer"
          >
            Change the key's limit on OpenRouter
          </a>
        </>
      ) : (
        <p className="mt-1 text-sm">{data.keyError ?? "Not known yet."}</p>
      )}
    </Card>
  );
}

function Budget({
  data,
  owner,
  onChange,
}: {
  data: OpenRouterResponse;
  owner: boolean;
  onChange: (d: OpenRouterResponse) => void;
}) {
  const [value, setValue] = useState(data.budgetUsd === null ? "" : String(data.budgetUsd));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setValue(data.budgetUsd === null ? "" : String(data.budgetUsd));
  }, [data.budgetUsd]);

  async function save(budgetUsd: number | null) {
    setBusy(true);
    setError(null);
    try {
      onChange(await openrouterApi.save({ budgetUsd }));
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  const spent = data.spend.totalMicroUsd;
  const budget = data.budgetUsd;
  const parsed = value.trim() === "" ? null : Number(value);
  const valid = parsed === null || (Number.isFinite(parsed) && parsed >= 0);
  return (
    <Card>
      <h2 className="font-semibold">Monthly limit</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Agents on OpenRouter models stop when it's used. Starts over on the 1st.
      </p>
      {budget !== null && (
        <div className="mt-3 text-xs">
          <div className="flex justify-between gap-2">
            <span className="font-medium">Used this month</span>
            <span className="tabular-nums text-slate-500 dark:text-slate-400">
              {formatCost(spent)} of {formatCost(budget * 1_000_000)}
            </span>
          </div>
          <Meter share={budget > 0 ? spent / (budget * 1_000_000) : 1} />
        </div>
      )}
      {owner ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) void save(parsed);
          }}
          className="mt-3 flex flex-wrap items-end gap-2"
        >
          <TextField
            className="w-36"
            label="Limit in dollars"
            inputMode="decimal"
            placeholder="No limit"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" variant="primary" disabled={busy || !valid}>
            Save
          </Button>
          {budget !== null && (
            <Button disabled={busy} onClick={() => void save(null)}>
              No limit
            </Button>
          )}
        </form>
      ) : (
        budget === null && <p className="mt-2 text-sm">No limit set.</p>
      )}
      <Details>
        <p>
          This is Shipmate's own limit, counted from what Shipmate records. People's own caps (Users
          page) and each agent's cap still apply too.
        </p>
        <p>
          A limit on the key itself, set on OpenRouter, also stops apps outside Shipmate that use
          the same key.
        </p>
      </Details>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

type SpendTab = "byModel" | "byUser" | "byCrew";
const SPEND_TABS: Array<{ id: SpendTab; label: string }> = [
  { id: "byModel", label: "Models" },
  { id: "byUser", label: "People" },
  { id: "byCrew", label: "Agents" },
];

function Spend({ spend }: { spend: OpenRouterResponse["spend"] }) {
  const [tab, setTab] = useState<SpendTab>("byModel");
  const rows: OpenRouterSpendRow[] = spend[tab];
  const most = Math.max(1, ...rows.map((r) => r.costMicroUsd));
  const month = new Date(`${spend.month}-15T00:00:00Z`).toLocaleDateString(undefined, {
    month: "long",
    timeZone: "UTC",
  });
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Spent in Shipmate, {month}</h2>
        <span className="text-lg font-semibold tabular-nums">
          {formatCost(spend.totalMicroUsd)}
        </span>
      </div>
      <div
        role="tablist"
        aria-label="Group spending by"
        className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
      >
        {SPEND_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cx(
              "rounded-md py-1.5 text-sm font-medium",
              focusRing,
              tab === t.id
                ? "bg-white shadow-xs dark:bg-slate-700"
                : "text-slate-600 dark:text-slate-300",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {rows.length ? (
        <ul className="mt-3 space-y-3">
          {rows.map((r) => (
            <li key={r.id ?? "none"} className="text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-medium">{r.name}</span>
                <span className="shrink-0 tabular-nums">{formatCost(r.costMicroUsd)}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-accent-600 dark:bg-accent-400"
                    style={{ width: `${Math.max(2, (r.costMicroUsd / most) * 100)}%` }}
                  />
                </div>
                <span className="shrink-0 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                  {r.calls} {r.calls === 1 ? "call" : "calls"}
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
          Nothing on OpenRouter yet this month.
        </p>
      )}
      <Details>
        <p>
          Worked out from OpenRouter's list prices for each reply. OpenRouter's own figure (above)
          is the exact one and also counts other apps using the key.
        </p>
      </Details>
    </Card>
  );
}

const CHIPS: Array<{ id: keyof Omit<ModelFilter, "text">; label: string }> = [
  { id: "picked", label: "Picked" },
  { id: "free", label: "Free" },
  { id: "images", label: "Sees pictures" },
  { id: "tools", label: "Uses tools" },
];

function Models({
  data,
  owner,
  onChange,
}: {
  data: OpenRouterResponse;
  owner: boolean;
  onChange: (d: OpenRouterResponse) => void;
}) {
  const res = useResource(() => openrouterApi.models());
  const [filter, setFilter] = useState<ModelFilter>({
    text: "",
    free: false,
    images: false,
    tools: false,
    picked: false,
  });
  const [sort, setSort] = useState<ModelSort>("cheapest");
  const [picked, setPicked] = useState(() => new Set(data.picked));
  const [shown, setShown] = useState(SHOWN);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const savedKey = [...data.picked].sort().join("\n");
  const pickedKey = [...picked].sort().join("\n");
  const dirty = savedKey !== pickedKey;
  const list = useMemo(
    () => filterModels(res.data?.models ?? [], filter, sort, picked),
    [res.data, filter, sort, picked],
  );

  function toggle(id: string, on: boolean) {
    setSaved(false);
    setPicked((p) => {
      const next = new Set(p);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const fresh = await openrouterApi.save({ models: [...picked] });
      onChange(fresh);
      setPicked(new Set(fresh.picked));
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  return (
    <Card>
      <h2 className="font-semibold">Models</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {picked.size
          ? `${picked.size} picked. Only these show when choosing a model.`
          : "Tick the ones you want. Until you do, all of them show when choosing a model."}
      </p>
      <div className="mt-3 grid grid-cols-[1fr_auto] items-end gap-2">
        <TextField
          label="Search"
          type="search"
          placeholder="Name or maker"
          value={filter.text}
          onChange={(e) => {
            setShown(SHOWN);
            setFilter({ ...filter, text: e.target.value });
          }}
        />
        <SelectField
          label="Sort"
          value={sort}
          onChange={(e) => setSort(e.target.value as ModelSort)}
        >
          <option value="cheapest">Cheapest</option>
          <option value="newest">Newest</option>
          <option value="context">Most context</option>
          <option value="name">Name</option>
        </SelectField>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {CHIPS.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={filter[c.id]}
            onClick={() => {
              setShown(SHOWN);
              setFilter({ ...filter, [c.id]: !filter[c.id] });
            }}
            className={cx(
              "rounded-full border px-3 py-1.5 text-xs font-medium",
              focusRing,
              filter[c.id]
                ? "border-accent-600 bg-accent-600 text-white dark:border-accent-500 dark:bg-accent-500/30 dark:text-accent-100"
                : "border-slate-300 text-slate-700 dark:border-slate-600 dark:text-slate-200",
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      {res.data && !res.data.live && (
        <div className="mt-3">
          <Notice>OpenRouter's list couldn't be reached, so this is the built-in one.</Notice>
        </div>
      )}
      <ErrorText>{res.error}</ErrorText>
      {!res.data && !res.error && <Loading />}
      {res.data && (
        <>
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            {list.length} {list.length === 1 ? "model" : "models"} · price per million tokens in /
            out
          </p>
          <ul className="mt-1 divide-y divide-slate-200 dark:divide-slate-700">
            {list.slice(0, shown).map((m) => (
              <ModelRow
                key={m.id}
                m={m}
                checked={picked.has(m.id)}
                disabled={!owner || (!m.usable && !picked.has(m.id))}
                onChange={(on) => toggle(m.id, on)}
              />
            ))}
          </ul>
          {list.length > shown && (
            <Button className="mt-2 w-full" onClick={() => setShown(shown + SHOWN * 2)}>
              Show more ({list.length - shown} left)
            </Button>
          )}
        </>
      )}
      {owner && (dirty || saved) && (
        <div className="sticky bottom-2 mt-3 flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white/95 p-2 pl-3 shadow-md backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
          <span className="text-sm">{dirty ? `${picked.size} picked` : "Saved"}</span>
          {dirty && (
            <div className="flex gap-2">
              <Button onClick={() => setPicked(new Set(data.picked))}>Undo</Button>
              <Button variant="primary" disabled={busy} onClick={() => void save()}>
                {busy ? "Saving…" : "Save"}
              </Button>
            </div>
          )}
        </div>
      )}
      <ErrorText>{error}</ErrorText>
      <Details>
        <p>
          Picking only changes which models show in lists. Agents already on another OpenRouter
          model keep it.
        </p>
        <p>
          "Needs an update" means OpenRouter added it after this Shipmate version was made. It
          becomes usable after updating Shipmate.
        </p>
        <p>
          Prices come from{" "}
          <a className={link} href="https://openrouter.ai/models" target="_blank" rel="noreferrer">
            openrouter.ai/models
          </a>{" "}
          and are checked once an hour.
        </p>
      </Details>
    </Card>
  );
}

function ModelRow({
  m,
  checked,
  disabled,
  onChange,
}: {
  m: OpenRouterModelDto;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <li>
      <label
        className={cx(
          "flex items-start gap-3 py-2.5",
          disabled ? "cursor-default" : "cursor-pointer",
        )}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-1 size-5 shrink-0 accent-accent-700"
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cx("min-w-0 truncate text-sm font-medium", !m.usable && "opacity-70")}>
              {m.name}
            </span>
            <span className="shrink-0 text-xs tabular-nums">
              {m.free ? (
                <Badge tone="ok">Free</Badge>
              ) : (
                `${perMillion(m.inPerMillion)} / ${perMillion(m.outPerMillion)}`
              )}
            </span>
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="min-w-0 truncate">{m.id}</span>
            {m.context ? <span>{contextLabel(m.context)} context</span> : null}
            {m.images && <span>sees pictures</span>}
            {!m.usable && <Badge tone="neutral">Needs an update</Badge>}
          </span>
        </span>
      </label>
    </li>
  );
}

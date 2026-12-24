import type {
  CodexCliStatusDto,
  CursorCliStatusDto,
  GeminiCliStatusDto,
  ProviderAuth,
  ProviderDto,
  ProviderKindDto,
} from "@shipmate/core";
import { type FormEvent, useCallback, useState } from "react";
import { api, errorMessage } from "../api.js";
import { useThemeText } from "../appearance.js";
import { isAdmin, useUser } from "../auth.js";
import { ChatGptCard } from "../components/ChatGptCard.js";
import { ClaudeCliCard } from "../components/ClaudeCliCard.js";
import { CodexCliCard } from "../components/CodexCliCard.js";
import { CursorCliCard } from "../components/CursorCliCard.js";
import { GeminiCliCard } from "../components/GeminiCliCard.js";
import { LocalAiCard } from "../components/LocalAiCard.js";
import {
  Badge,
  Button,
  Card,
  cx,
  ErrorText,
  focusRing,
  Muted,
  Page,
  PageHeader,
  SelectField,
  Table,
  TextAreaField,
  TextField,
  td,
  th,
} from "../components/ui.js";
import { usableModels } from "../lib/claude-cli.js";
import { codexChoices } from "../lib/codex-cli.js";
import { cursorChoices } from "../lib/cursor-cli.js";
import { geminiChoices } from "../lib/gemini-cli.js";
import { groupByProvider, providerLabel } from "../lib/models.js";
import { useModelResource, useResource } from "../lib/useResource.js";
import { href } from "../router.js";

const OLLAMA_URL = "http://localhost:11434/v1";
const isSelfHosted = (auth: ProviderAuth | undefined) => auth === "none" || auth === "optional-key";

function parseModels(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

export function ProvidersPage() {
  const t = useThemeText();
  const user = useUser();
  const owner = user.role === "owner";
  const providers = useResource(() => api.listProviders());
  const models = useModelResource(() => api.listModels().then((r) => r.models));
  const kinds = providers.data?.kinds ?? [];
  const [cliSignedIn, setCliSignedIn] = useState(false);
  const onCliStatus = useCallback((s: { signedIn: boolean }) => setCliSignedIn(s.signedIn), []);
  const [codexModels, setCodexModels] = useState<Array<{ ref: string; name: string }>>([]);
  const onCodexStatus = useCallback((s: CodexCliStatusDto) => setCodexModels(codexChoices(s)), []);
  const [cursorModels, setCursorModels] = useState<Array<{ ref: string; name: string }>>([]);
  const onCursorStatus = useCallback(
    (s: CursorCliStatusDto) => setCursorModels(cursorChoices(s)),
    [],
  );
  const [geminiModels, setGeminiModels] = useState<Array<{ ref: string; name: string }>>([]);
  const onGeminiStatus = useCallback(
    (s: GeminiCliStatusDto) => setGeminiModels(geminiChoices(s)),
    [],
  );
  const usable = models.data
    ? usableModels(models.data, cliSignedIn, codexModels, cursorModels, geminiModels)
    : null;

  const reloadAll = async () => {
    await Promise.all([providers.reload(), models.reload()]);
  };

  return (
    <Page wide>
      <PageHeader
        icon="providers"
        title="Providers"
        description={
          owner
            ? "Model providers are shared by the whole instance. Keys are stored on the server and never shown again."
            : "Model providers are configured by the owner."
        }
      />
      <ErrorText>{providers.error}</ErrorText>
      <div className="space-y-4">
        {providers.data?.providers.length === 0 && (
          <Muted>No providers configured yet{owner ? ". Add one below." : "."}</Muted>
        )}
        {providers.data?.providers.map((p) => (
          <ProviderCard
            key={`${p.id}:${p.baseUrl ?? ""}:${p.models.join(",")}`}
            provider={p}
            kind={kinds.find((k) => k.kind === p.kind)}
            owner={owner}
            onChanged={reloadAll}
          />
        ))}
        {owner && providers.data && (
          <AddProvider
            kinds={kinds.filter((k) => k.kind !== "openai-chatgpt" && k.kind !== "claude-code-cli")}
            onAdded={reloadAll}
          />
        )}
      </div>

      <div className="mt-4">
        {owner && (
          <div className="mb-4">
            <LocalAiCard onUsed={() => void reloadAll()} />
          </div>
        )}
        <div className="mb-4">
          <ChatGptCard onChanged={reloadAll} />
        </div>
        <ClaudeCliCard onStatus={onCliStatus} />
        <div className="mt-4">
          <CodexCliCard onStatus={onCodexStatus} />
        </div>
        <div className="mt-4">
          <CursorCliCard onStatus={onCursorStatus} />
        </div>
        <div className="mt-4">
          <GeminiCliCard onStatus={onGeminiStatus} />
        </div>
      </div>

      <h2 className="mt-10 mb-1 text-lg font-semibold">Models</h2>
      <Muted>{t("Models crew members can use with the providers and sign-ins above.")}</Muted>
      <ErrorText>{models.error}</ErrorText>
      {usable && usable.length === 0 && (
        <div className="mt-3">
          <Muted>No models yet. Add a provider or sign in above and its models show up here.</Muted>
        </div>
      )}
      {usable && usable.length > 0 && (
        <div className="mt-3">
          {[...groupByProvider(usable.map((m) => ({ ...m, provider: m.source })))].map(
            ([source, list]) => (
              <details
                key={source}
                className="mb-2 rounded-xl border border-slate-200 dark:border-slate-800"
              >
                <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-sm">
                  <span className="font-medium">{providerLabel(source)}</span>
                  <Badge tone="ok">
                    {list.length} model{list.length === 1 ? "" : "s"}
                  </Badge>
                </summary>
                <div className="px-2 pb-2">
                  <Table>
                    <thead>
                      <tr>
                        <th className={th}>Model</th>
                        <th className={th}>Reference</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((m) => (
                        <tr key={m.ref}>
                          <td className={td}>{m.name}</td>
                          <td className={`${td} font-mono text-xs`}>{m.ref}</td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              </details>
            ),
          )}
        </div>
      )}
    </Page>
  );
}

function ProviderCard({
  provider,
  kind,
  owner,
  onChanged,
}: {
  provider: ProviderDto;
  kind: ProviderKindDto | undefined;
  owner: boolean;
  onChanged: () => Promise<void>;
}) {
  const user = useUser();
  const selfHosted = isSelfHosted(kind?.auth) || provider.models.length > 0;
  const takesKey = kind?.auth === "api-key" || kind?.auth === "optional-key";
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [modelsText, setModelsText] = useState(provider.models.join("\n"));
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const modelsDirty = modelsText !== provider.models.join("\n");

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
      await onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const probe = () =>
    run("probe", async () => {
      const { models } = await api.probeProvider(provider.id);
      setModelsText(models.join("\n"));
    });

  function saveConnection(e: FormEvent) {
    e.preventDefault();
    void run("conn", async () => {
      await api.updateProvider(provider.id, {
        ...(selfHosted ? { baseUrl: baseUrl.trim() || null } : {}),
        ...(apiKey ? { apiKey } : {}),
      });
      setApiKey("");
    });
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">{provider.label}</h2>
            <span className="min-w-0 max-w-full [&>span]:whitespace-normal">
              <Badge>{kind?.label ?? provider.kind}</Badge>
            </span>
            {provider.enabled ? <Badge tone="ok">enabled</Badge> : <Badge>disabled</Badge>}
            {provider.hasSecret && <Badge tone="accent">key stored</Badge>}
          </div>
          {provider.baseUrl && (
            <p className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
              {provider.baseUrl}
            </p>
          )}
          {provider.kind === "openrouter" && isAdmin(user) && (
            <a
              href={href("/openrouter")}
              className="mt-1 inline-block text-sm font-medium text-accent-700 underline dark:text-accent-300"
            >
              Balance, spending limit and models
            </a>
          )}
        </div>
        {owner && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy !== null}
              onClick={() =>
                void run("toggle", () =>
                  api.updateProvider(provider.id, { enabled: !provider.enabled }),
                )
              }
            >
              {provider.enabled ? "Disable" : "Enable"}
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={busy !== null}
              onClick={() => {
                if (window.confirm(`Delete provider "${provider.label}"?`)) {
                  void run("delete", () => api.deleteProvider(provider.id));
                }
              }}
            >
              Delete
            </Button>
          </div>
        )}
      </div>

      {owner && (selfHosted || takesKey) && (
        <form onSubmit={saveConnection} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
          {selfHosted && (
            <TextField
              label="Base URL"
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          )}
          {takesKey && (
            <TextField
              label={provider.hasSecret ? "Replace API key" : "API key"}
              type="password"
              autoComplete="off"
              placeholder={provider.hasSecret ? "Leave blank to keep the stored key" : ""}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          )}
          <div className="flex items-end gap-2">
            <Button type="submit" disabled={busy !== null}>
              Save
            </Button>
            {provider.hasSecret && kind?.auth === "optional-key" && (
              <Button
                variant="ghost"
                disabled={busy !== null}
                onClick={() =>
                  void run("clear", () => api.updateProvider(provider.id, { apiKey: "" }))
                }
              >
                Clear key
              </Button>
            )}
          </div>
        </form>
      )}

      {selfHosted && (
        <div className="mt-4 space-y-2">
          {owner ? (
            <>
              <TextAreaField
                label="Model ids"
                hint="One per line. Probe asks the server for its model list."
                mono
                rows={Math.min(10, Math.max(3, modelsText.split("\n").length + 1))}
                value={modelsText}
                onChange={(e) => setModelsText(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy !== null} onClick={() => void probe()}>
                  {busy === "probe" ? "Probing…" : "Probe models"}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!modelsDirty || busy !== null}
                  onClick={() =>
                    void run("models", () =>
                      api.updateProvider(provider.id, { models: parseModels(modelsText) }),
                    )
                  }
                >
                  Save models
                </Button>
              </div>
            </>
          ) : (
            <p className="text-sm">
              <span className="font-medium">Models: </span>
              {provider.models.length ? provider.models.join(", ") : "none"}
            </p>
          )}
          {owner && (
            <PhotoSupport
              provider={provider}
              busy={busy !== null}
              onSave={(vision) =>
                void run("vision", () => api.updateProvider(provider.id, { vision }))
              }
            />
          )}
          {owner && provider.models.length > 0 && (
            <AppAgents
              provider={provider}
              busy={busy !== null}
              onSave={(model, limit) =>
                void run("app-agents", () =>
                  api.updateProvider(provider.id, { appAgents: { model, limit } }),
                )
              }
            />
          )}
          {owner && (
            <ContextSize
              provider={provider}
              busy={busy !== null}
              onSave={(patch) => void run("context", () => api.updateProvider(provider.id, patch))}
            />
          )}
        </div>
      )}
      <div className="mt-3">
        <ErrorText>{error}</ErrorText>
      </div>
    </Card>
  );
}

/** What the server said about photos, in a word: yes, no, some, or not said. */
function serverSaysPhotos(provider: ProviderDto): string {
  const said = provider.models.map((m) => provider.modelVision?.[m]);
  if (!said.length || said.every((v) => v === undefined)) return "not said";
  if (said.every((v) => v === true)) return "yes";
  if (said.every((v) => v === false)) return "no";
  return "some";
}

function AppAgents({
  provider,
  busy,
  onSave,
}: {
  provider: ProviderDto;
  busy: boolean;
  onSave: (model: string, limit: number) => void;
}) {
  return (
    <details className="max-w-xl pt-3">
      <summary className={cx("cursor-pointer rounded text-sm font-medium", focusRing)}>
        App building agents
      </summary>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        Start with a working app, then assign each feature to a separate agent on this model. Enable
        “Let it start helper agents” for crew members without full access. Extra requests use time
        and memory.
      </p>
      <div className="mt-3 space-y-3">
        {provider.models.map((model) => {
          const limit =
            provider.appAgentLimits && Object.hasOwn(provider.appAgentLimits, model)
              ? (provider.appAgentLimits[model] ?? 0)
              : 0;
          const slots = provider.modelSlots?.[model];
          return (
            <div
              key={model}
              className="rounded-lg border border-slate-200 p-3 dark:border-slate-700"
            >
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-accent-600"
                  disabled={busy}
                  checked={limit > 0}
                  onChange={(e) => onSave(model, e.target.checked ? 1 : 0)}
                />
                <span className="min-w-0 break-words font-mono">{model}</span>
              </label>
              {limit > 0 && (
                <SelectField
                  className="mt-2 max-w-sm"
                  label="Feature agents"
                  disabled={busy}
                  value={limit}
                  onChange={(e) => onSave(model, Number(e.target.value))}
                  hint={
                    slots
                      ? `Server reports ${slots} ${slots === 1 ? "slot" : "slots"}. ${slots < limit ? `Using ${slots} at a time.` : ""}`
                      : "Concurrency unknown. Use Sequential unless this server can handle simultaneous requests."
                  }
                >
                  <option value={1}>Sequential · one at a time</option>
                  {[2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n} disabled={!!slots && n > slots}>
                      Parallel · up to {n}
                    </option>
                  ))}
                </SelectField>
              )}
            </div>
          );
        })}
      </div>
    </details>
  );
}

/** Whether a self-hosted server's models get photos. */
function PhotoSupport({
  provider,
  busy,
  onSave,
}: {
  provider: ProviderDto;
  busy: boolean;
  onSave: (vision: boolean | null) => void;
}) {
  const value =
    provider.vision === null || provider.vision === undefined ? "" : String(provider.vision);
  return (
    <SelectField
      className="max-w-xs pt-2"
      label="Can see photos"
      hint="Yes sends photos straight to these models. No hands them to another model."
      disabled={busy}
      value={value}
      onChange={(e) => onSave(e.target.value === "" ? null : e.target.value === "true")}
    >
      <option value="">Ask the server ({serverSaysPhotos(provider)})</option>
      <option value="true">Yes</option>
      <option value="false">No</option>
    </SelectField>
  );
}

/** `524288` → `512K`. */
function tokenSize(n: number): string {
  return n >= 1024 ? `${Math.round(n / 1024)}K` : String(n);
}

/** A whole number of tokens typed in, or null when blank. */
function typedTokens(text: string): number | null {
  return text.trim() ? Number(text.trim()) : null;
}

/** How much chat each model on a self-hosted server holds, its longest reply, and the overrides. */
function ContextSize({
  provider,
  busy,
  onSave,
}: {
  provider: ProviderDto;
  busy: boolean;
  onSave: (patch: { contextWindow: number | null; maxOutput: number | null }) => void;
}) {
  const [text, setText] = useState(provider.contextWindow ? String(provider.contextWindow) : "");
  const [replyText, setReplyText] = useState(provider.maxOutput ? String(provider.maxOutput) : "");
  const value = typedTokens(text);
  const reply = typedTokens(replyText);
  const valid = value === null || (Number.isInteger(value) && value >= 1024);
  const replyValid = reply === null || (Number.isInteger(reply) && reply >= 256);
  const dirty = value !== provider.contextWindow || reply !== provider.maxOutput;
  return (
    <div className="pt-2">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && replyValid && dirty) onSave({ contextWindow: value, maxOutput: reply });
        }}
      >
        <TextField
          className="max-w-xs"
          label="Context size (tokens)"
          hint="How much chat a model can hold. Leave blank to use what the server reports."
          inputMode="numeric"
          placeholder="From the server"
          value={text}
          onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ""))}
        />
        {!valid && <ErrorText>Use a whole number of at least 1024.</ErrorText>}
        <TextField
          className="max-w-xs"
          label="Longest reply (tokens)"
          hint="Leave blank for unlimited replies within the model’s remaining context. Thinking counts too."
          inputMode="numeric"
          placeholder="Unlimited"
          value={replyText}
          onChange={(e) => setReplyText(e.target.value.replace(/[^0-9]/g, ""))}
        />
        {!replyValid && <ErrorText>Use a whole number of at least 256.</ErrorText>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={busy || !valid || !replyValid || !dirty}>
            Save sizes
          </Button>
          {replyText && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setReplyText("")}
            >
              Use unlimited
            </Button>
          )}
        </div>
      </form>
      {provider.models.length > 0 && (
        <details className="mt-1">
          <summary
            className={cx(
              "cursor-pointer rounded text-sm font-medium text-slate-600 dark:text-slate-300",
              focusRing,
            )}
          >
            More details
          </summary>
          <div className="mt-2 space-y-2 text-sm text-slate-600 dark:text-slate-300">
            <ul className="space-y-1">
              {provider.models.map((m) => {
                const reported = provider.modelContexts[m];
                const size = provider.contextWindow ?? reported ?? provider.defaultContextWindow;
                const source = provider.contextWindow
                  ? "set here"
                  : reported
                    ? "from the server"
                    : "the server didn't say, so Shipmate plays safe";
                const longest = provider.modelMaxOutputs?.[m];
                return (
                  <li key={m} className="break-words">
                    <span className="font-mono text-xs">{m}</span>: {tokenSize(size)} ({source})
                    {provider.maxOutput && longest
                      ? `, replies up to ${tokenSize(longest)}`
                      : ", no reply cap"}
                  </li>
                );
              })}
            </ul>
            <p>
              Long chats are summarised to fit. Too high and the server may drop the start of the
              chat; too low and long chats end early.
            </p>
            <p>
              Unlimited lets the model use the space left after chat history, tools and a safety
              margin. The server can still enforce its own output limit.
            </p>
          </div>
        </details>
      )}
    </div>
  );
}

export function AddProvider({
  kinds,
  onAdded,
}: {
  kinds: ProviderKindDto[];
  onAdded: () => Promise<void>;
}) {
  const firstAvailable = kinds.find((k) => !k.comingSoon)?.kind ?? "";
  const [kindId, setKindId] = useState(firstAvailable);
  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(OLLAMA_URL);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const kind = kinds.find((k) => k.kind === kindId);
  const auth = kind?.auth;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!kind || kind.comingSoon) return;
    setBusy(true);
    setError(null);
    try {
      await api.createProvider({
        kind: kind.kind,
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(isSelfHosted(auth) && baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
        ...((auth === "api-key" || auth === "optional-key") && apiKey ? { apiKey } : {}),
      });
      setLabel("");
      setApiKey("");
      await onAdded();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="mb-3 font-semibold">Add a provider</h2>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Kind"
            value={kindId}
            onChange={(e) => {
              setKindId(e.target.value);
              const k = kinds.find((x) => x.kind === e.target.value);
              setBaseUrl(k?.auth === "none" ? OLLAMA_URL : "");
            }}
          >
            {kinds.map((k) => (
              <option key={k.kind} value={k.kind} disabled={k.comingSoon}>
                {k.label}
                {k.comingSoon ? " (coming soon)" : ""}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Label (optional)"
            placeholder={kind?.label}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        {kinds.some((k) => k.comingSoon) && (
          <Muted>
            Coming soon:{" "}
            {kinds
              .filter((k) => k.comingSoon)
              .map((k) => k.label)
              .join(", ")}
            .
          </Muted>
        )}
        {auth === "api-key" && (
          <TextField
            label="API key"
            type="password"
            autoComplete="off"
            required
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
        )}
        {isSelfHosted(auth) && (
          <TextField
            label="Base URL"
            type="url"
            required
            placeholder={auth === "none" ? OLLAMA_URL : "https://example.local/v1"}
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        )}
        {auth === "optional-key" && (
          <TextField
            label="API key (optional)"
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
        )}
        {isSelfHosted(auth) && (
          <Muted>After adding it, use Probe models on the provider to fetch its model list.</Muted>
        )}
        {(auth === "oauth" || auth === "external") && (
          <Muted>This provider signs in outside Shipmate; no key is needed here.</Muted>
        )}
        <ErrorText>{error}</ErrorText>
        <Button type="submit" variant="primary" disabled={busy || !kind || kind.comingSoon}>
          {busy ? "Adding…" : "Add provider"}
        </Button>
      </form>
    </Card>
  );
}

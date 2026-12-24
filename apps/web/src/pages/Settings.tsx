import { type LocalReasoning, STOCK_CAPTAIN_NAME } from "@shipmate/core";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { api, errorMessage } from "../api.js";
import { useCrewName, useThemeText, useThemeWords } from "../appearance.js";
import { useAuth, useUser } from "../auth.js";
import { AppearanceSettings } from "../components/AppearanceSettings.js";
import { BackupModels } from "../components/BackupModels.js";
import { BackupSettings } from "../components/BackupSettings.js";
import {
  AppSizeSetting,
  ChatAppSettings,
  SharedChatLinks,
  ToolCallSettings,
} from "../components/ChatSettings.js";
import { DeviceSettings } from "../components/DeviceSettings.js";
import { NavIcon } from "../components/icons.js";
import { LogsSettings } from "../components/LogsSettings.js";
import { MobileNavigationSettings } from "../components/MobileNavigation.js";
import { ModelSelect } from "../components/ModelSelect.js";
import { OidcSettings } from "../components/OidcSettings.js";
import { PetSettings } from "../components/PetSettings.js";
import { PhotoSettings } from "../components/PhotoSettings.js";
import { ProfileSettings } from "../components/ProfileSettings.js";
import { PushSettings } from "../components/PushSettings.js";
import { SandboxIsolation } from "../components/SandboxIsolation.js";
import { SandboxSettings } from "../components/SandboxSettings.js";
import { TerminalSettings } from "../components/TerminalSettings.js";
import { TwoStepSettings } from "../components/TwoStepSettings.js";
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
  TextField,
} from "../components/ui.js";
import { VoiceSettings } from "../components/VoiceSettings.js";
import { WebSearchSettings } from "../components/WebSearchSettings.js";
import { claudeCliApi } from "../lib/claude-cli.js";
import { codexChoices, codexCliApi } from "../lib/codex-cli.js";
import { cursorChoices, cursorCliApi } from "../lib/cursor-cli.js";
import { geminiChoices, geminiCliApi } from "../lib/gemini-cli.js";
import {
  CLAUDE_CODE_PROVIDER,
  CREW_DEFAULT,
  defaultModelStatus,
  providerLabel,
  providerOf,
} from "../lib/models.js";
import {
  SETTINGS_GROUPS,
  type SettingsSection,
  searchDestinations,
  settingsEntries,
  visibleSections,
} from "../lib/nav.js";
import { useModelResource, useResource } from "../lib/useResource.js";
import { href } from "../router.js";

function Saved({ show }: { show: boolean }) {
  return show ? (
    <span className="text-sm text-emerald-700 dark:text-emerald-300">Saved</span>
  ) : null;
}

/** One settings screen at #/settings/<section>; the overview and other sections route elsewhere. */
export function SettingsPage({ section }: { section: string }) {
  switch (section) {
    case "profile":
      return (
        <SettingsSectionPage title="Profile and account">
          <ProfileSettings />
          <MyAccount />
          <TwoStepSettings />
          <DeviceSettings />
        </SettingsSectionPage>
      );
    case "navigation":
      return (
        <SettingsSectionPage title="Mobile navigation">
          <MobileNavigationSettings />
        </SettingsSectionPage>
      );
    case "appearance":
      return (
        <SettingsSectionPage title="Appearance">
          <AppearanceSettings heading={false} />
        </SettingsSectionPage>
      );
    case "notifications":
      return (
        <SettingsSectionPage title="Notifications">
          <PushSettings heading={false} />
        </SettingsSectionPage>
      );
    case "chat":
      return (
        <SettingsSectionPage title="Chat and apps">
          <ToolCallSettings />
          <ChatAppSettings />
          <AppSizeSetting />
          <SharedChatLinks />
        </SettingsSectionPage>
      );
    case "general":
      return (
        <SettingsSectionPage title="General">
          <InstanceSettings part="general" />
          <WebSearchSettings />
          <SetupGuide />
        </SettingsSectionPage>
      );
    case "models":
      return (
        <SettingsSectionPage title="Default and local models">
          <InstanceSettings part="models" />
        </SettingsSectionPage>
      );
    case "media":
      return (
        <SettingsSectionPage title="Photos and voice">
          <PhotoSettings />
          <VoiceSettings />
          <PetSettings />
        </SettingsSectionPage>
      );
    case "sandbox":
      return (
        <SettingsSectionPage title="Shipyard sandbox" ownerOnly>
          <SandboxSettings />
          <SandboxIsolation />
        </SettingsSectionPage>
      );
    case "sign-in":
      return (
        <SettingsSectionPage title="Single sign-on" ownerOnly>
          <OidcSettings />
        </SettingsSectionPage>
      );
    case "backups":
      return (
        <SettingsSectionPage title="Backups" ownerOnly>
          <BackupSettings />
        </SettingsSectionPage>
      );
    case "logs":
      return (
        <SettingsSectionPage title="Logs" ownerOnly>
          <LogsSettings />
        </SettingsSectionPage>
      );
    case "terminal":
      return (
        <SettingsSectionPage title="Terminal" ownerOnly wide>
          <TerminalSettings />
        </SettingsSectionPage>
      );
    default:
      return <SettingsOverview />;
  }
}

function SettingsSectionPage({
  title,
  ownerOnly,
  wide,
  children,
}: {
  title: string;
  ownerOnly?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const user = useUser();
  const t = useThemeText();
  return (
    <Page wide={!!wide}>
      <PageHeader title={t(title)} />
      {ownerOnly && user.role !== "owner" ? (
        <Muted>Only the owner can change these.</Muted>
      ) : (
        <div className="space-y-6">{children}</div>
      )}
    </Page>
  );
}

/** #/settings: every section as a tile with a one-line hint, grouped, with a filter box. */
function SettingsOverview() {
  const user = useUser();
  const t = useThemeText();
  const [query, setQuery] = useState("");
  // Searching finds every section by its own name; browsing shows the short list.
  const sections = query.trim()
    ? searchDestinations(visibleSections(user), query)
    : settingsEntries(user);
  const grouped = query.trim() ? [{ group: null, items: sections }] : groupSections(sections);
  return (
    <Page>
      <PageHeader
        icon="settings"
        title="Settings"
        description="Everything you can set up, in one place."
      />
      <label className="relative mb-6 block">
        <span className="sr-only">Find a setting</span>
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-500 dark:text-slate-400">
          <NavIcon name="search" size={16} />
        </span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a setting, like password, Discord or API key"
          className={cx(
            "w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-3 pl-9 text-sm dark:border-slate-700 dark:bg-slate-900",
            focusRing,
          )}
        />
      </label>
      {sections.length === 0 && <Muted>No settings match “{query.trim()}”.</Muted>}
      <div className="space-y-6">
        {grouped.map((g) => (
          <section key={g.group ?? "results"}>
            {g.group && (
              <h2 className="mb-2 text-[11px] font-semibold tracking-wider text-accent-700 uppercase dark:text-accent-300">
                {t(g.group)}
              </h2>
            )}
            <ul className="grid gap-2 sm:grid-cols-2">
              {g.items.map((s) => (
                <li key={s.id}>
                  <a
                    href={href(s.path)}
                    className={cx(
                      "flex h-full items-start gap-3 rounded-lg border border-slate-200 bg-white p-3 transition duration-150 hover:border-accent-300 hover:bg-accent-50/50 active:scale-[0.98] active:bg-accent-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-accent-700 dark:hover:bg-slate-800/60",
                      focusRing,
                    )}
                  >
                    <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md bg-accent-50 text-accent-700 dark:bg-accent-950/60 dark:text-accent-300">
                      <NavIcon name={s.icon} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{t(s.label)}</span>
                      <span className="block text-xs text-slate-500 dark:text-slate-400">
                        {t(s.hint)}
                      </span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Page>
  );
}

function groupSections(sections: SettingsSection[]) {
  return SETTINGS_GROUPS.map((group) => ({
    group,
    items: sections.filter((s) => s.group === group),
  })).filter((g) => g.items.length > 0);
}

/**
 * Settings everyone on this Shipmate shares: General (the coordinator and how much runs at once)
 * or everything about models, which sits with the providers.
 */
function InstanceSettings({ part }: { part: "general" | "models" }) {
  const user = useUser();
  const owner = user.role === "owner";
  const t = useThemeText();
  const words = useThemeWords();
  const crewName = useCrewName();
  const settings = useResource(() => api.getSettings());
  const models = useModelResource(() => api.listModels().then((r) => r.models));
  // The Claude subscription is not a provider: it can still be the crew default when signed in.
  const cli = useResource(() => claudeCliApi.status().then((r) => r.claudeCli));
  const claudeSignedIn = !!cli.data?.signedIn;
  const codex = useModelResource(() => codexCliApi.status().then((r) => r.codexCli));
  const codexModels = codexChoices(codex.data);
  const cursor = useResource(() => cursorCliApi.status().then((r) => r.cursorCli));
  const cursorModels = cursorChoices(cursor.data);
  const gemini = useResource(() => geminiCliApi.status().then((r) => r.geminiCli));
  const geminiModels = geminiChoices(gemini.data);
  const crew = useResource(() => api.listCrew().then((r) => r.crew));
  const ownModel = (crew.data ?? []).filter((c) => c.backend === "pi" && c.model !== CREW_DEFAULT);
  const [moving, setMoving] = useState(false);
  const [captainName, setCaptainName] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [backupModels, setBackupModels] = useState<string[]>([]);
  const [tasksAtOnce, setTasksAtOnce] = useState(3);
  const [localReasoning, setLocalReasoning] = useState<LocalReasoning>("auto");
  const [localReviewer, setLocalReviewer] = useState("");
  const [localSimpleModel, setLocalSimpleModel] = useState("");
  const [localComplexModel, setLocalComplexModel] = useState("");
  const [learnSolutions, setLearnSolutions] = useState(true);
  const reviewers = (models.data ?? []).filter((m) => m.available && m.reviewerKind);
  const local = reviewers.filter((m) => m.reviewerKind === "local");
  const free = reviewers.filter((m) => m.reviewerKind === "openrouter-free");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (settings.data) {
      // The stock name shows as the style's word and saves back as the stock name.
      setCaptainName(crewName(settings.data.captainName));
      setDefaultModel(settings.data.defaultModel);
      setBackupModels(settings.data.backupModels ?? []);
      setTasksAtOnce(settings.data.tasksAtOnce);
      setLocalReasoning(settings.data.localReasoning);
      setLocalReviewer(settings.data.localReviewer);
      setLocalSimpleModel(settings.data.localSimpleModel);
      setLocalComplexModel(settings.data.localComplexModel);
      setLearnSolutions(settings.data.learnSolutions);
    }
  }, [settings.data, crewName]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const picked = captainName.trim();
      const next = await api.updateSettings({
        captainName: picked === words.captain ? STOCK_CAPTAIN_NAME : picked,
        defaultModel,
        backupModels,
        localReasoning,
        ...(learnSolutions !== settings.data?.learnSolutions ? { learnSolutions } : {}),
        ...(localSimpleModel !== settings.data?.localSimpleModel ? { localSimpleModel } : {}),
        ...(localComplexModel !== settings.data?.localComplexModel ? { localComplexModel } : {}),
        ...(localReviewer !== settings.data?.localReviewer ? { localReviewer } : {}),
        tasksAtOnce,
      });
      settings.setData(next);
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="mb-1 font-semibold">
        {part === "general" ? "For everyone" : "Models for everyone"}
      </h2>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        {owner ? "Shared by everyone on this instance." : "Only the owner can change these."}
      </p>
      <ErrorText>{settings.error}</ErrorText>
      {settings.data && (
        <form onSubmit={save} className="space-y-4">
          {part === "general" && (
            <>
              <TextField
                label="Coordinator name"
                hint={t(
                  `The coordinator crew member (${settings.data.captainSlug}) answers in the Bridge and hands work to the others.`,
                )}
                required
                disabled={!owner}
                value={captainName}
                onChange={(e) => setCaptainName(e.target.value)}
              />
              <SelectField
                label="Tasks at once"
                hint="How many handed-over jobs run at the same time. Pick fewer if your model or computer is slow."
                disabled={!owner}
                value={String(tasksAtOnce)}
                onChange={(e) => setTasksAtOnce(Number(e.target.value))}
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </SelectField>
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">Core MCP servers:</span>
                {settings.data.mcpEnabled ? (
                  <Badge tone="ok">enabled</Badge>
                ) : (
                  <Badge>disabled</Badge>
                )}
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  (set in the server config)
                </span>
              </div>
            </>
          )}
          {part === "models" && (
            <>
              <ModelSelect
                label="Default model"
                hint={t(
                  "Every crew member set to the default uses this, and follows it when you change it. A crew member can still get its own model on its page.",
                )}
                value={defaultModel}
                onChange={setDefaultModel}
                models={models.data}
                disabled={!owner}
                claudeCode={claudeSignedIn || providerOf(defaultModel) === CLAUDE_CODE_PROVIDER}
                codexModels={codexModels}
                cursorModels={cursorModels}
                geminiModels={geminiModels}
              />
              {models.data &&
                !cli.loading &&
                !codex.loading &&
                !cursor.loading &&
                !gemini.loading && (
                  <DefaultModelNotice
                    status={defaultModelStatus(
                      defaultModel,
                      models.data,
                      claudeSignedIn,
                      codexModels.length > 0,
                      cursorModels.length > 0,
                      geminiModels.length > 0,
                    )}
                    claudeSignedIn={claudeSignedIn}
                    saved={defaultModel === settings.data.defaultModel}
                  />
                )}
              <BackupModels
                value={backupModels}
                onChange={setBackupModels}
                models={models.data}
                disabled={!owner}
                claudeCode={claudeSignedIn}
                codexModels={codexModels}
                cursorModels={cursorModels}
                geminiModels={geminiModels}
                hint={t(
                  "When an agent's model reaches a usage limit, the next one here answers instead. Agents can have their own on their Settings tab.",
                )}
                emptyNote={owner ? undefined : "None."}
              />
              {owner && ownModel.length > 0 && (
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="text-slate-600 dark:text-slate-400">
                    {ownModel.length === 1
                      ? `${crewName(ownModel[0]?.name ?? "")} has its own model.`
                      : t(`${ownModel.length} crew members have their own model.`)}
                  </span>
                  <Button
                    type="button"
                    disabled={moving}
                    onClick={async () => {
                      setMoving(true);
                      setError(null);
                      try {
                        await api.moveCrewToDefaultModel();
                        await crew.reload();
                      } catch (err) {
                        setError(errorMessage(err));
                      } finally {
                        setMoving(false);
                      }
                    }}
                  >
                    {moving ? "Switching…" : "Put everyone on the default"}
                  </Button>
                </div>
              )}
              <SelectField
                label="Local reasoning"
                hint="For chats on Ollama and OpenAI-compatible servers. Auto narrows the tool list, plans multi-step work and reviews research, attachments and failed lookups. Extra calls take time and may cost money on hosted endpoints."
                disabled={!owner}
                value={localReasoning}
                onChange={(e) => setLocalReasoning(e.target.value as LocalReasoning)}
              >
                <option value="auto">Auto</option>
                <option value="thorough">Thorough · plan and review every eligible request</option>
                <option value="off">Off · no extra calls</option>
              </SelectField>
              {(
                [
                  ["Simple questions", localSimpleModel, setLocalSimpleModel],
                  ["Complex questions and research", localComplexModel, setLocalComplexModel],
                ] as const
              ).map(([label, value, setValue]) => (
                <SelectField
                  key={label}
                  label={label}
                  hint={
                    label === "Simple questions"
                      ? "Optional for local chats. The chosen server receives the chat history and can run tools. Private chats keep their assigned model."
                      : "Use a stronger model for diagnostics and research. Multi-step tasks in between keep the assigned model."
                  }
                  disabled={!owner || localReasoning === "off"}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                >
                  <option value="">Assigned model</option>
                  {value && !local.some((m) => m.ref === value) && (
                    <option value={value}>{value} (unavailable)</option>
                  )}
                  {local.map((m) => (
                    <option key={m.ref} value={m.ref}>
                      {m.ref}
                    </option>
                  ))}
                </SelectField>
              ))}
              <SelectField
                label="Learn confirmed solutions"
                hint="After a person replies “that worked” in a one-on-one local chat, save the question and fix in that agent’s memory for them. For multiple suggestions, say “That worked, I…” and name the fix. They can edit or delete it there. Excludes private and group chats."
                disabled={!owner || localReasoning === "off"}
                value={learnSolutions ? "on" : "off"}
                onChange={(e) => setLearnSolutions(e.target.value === "on")}
              >
                <option value="on">Save and suggest confirmed fixes (default)</option>
                <option value="off">Off</option>
              </SelectField>
              <SelectField
                label="Reviewer for local chats"
                hint="A failed review can trigger one rewrite and a second check. Private chats and attachments always use the answering model for review."
                disabled={!owner || localReasoning === "off"}
                value={localReviewer}
                onChange={(e) => setLocalReviewer(e.target.value)}
              >
                <option value="">Same model · fresh context</option>
                {localReviewer && !reviewers.some((m) => m.ref === localReviewer) && (
                  <option value={localReviewer}>{localReviewer} (unavailable)</option>
                )}
                {local.length > 0 && (
                  <optgroup label="Your model servers">
                    {local.map((m) => (
                      <option key={m.ref} value={m.ref}>
                        {m.ref}
                      </option>
                    ))}
                  </optgroup>
                )}
                {free.length > 0 && (
                  <optgroup label="OpenRouter · free only">
                    {free.map((m) => (
                      <option key={m.ref} value={m.ref}>
                        {m.id === "openrouter/free" ? "Free Models Router (automatic)" : m.id}
                      </option>
                    ))}
                  </optgroup>
                )}
              </SelectField>
              {localReviewer && localReasoning !== "off" && (
                <p className="text-sm text-amber-800 dark:text-amber-300">
                  {localReviewer.startsWith("openrouter/")
                    ? "OpenRouter and its selected provider"
                    : "The selected server"}{" "}
                  will receive each reviewed request, answer, tool names and public web excerpts for
                  everyone on this instance. Answers can include private information.
                </p>
              )}
              {owner && !free.length && (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  To offer free cloud reviewers,{" "}
                  <a className="underline" href={href("/openrouter")}>
                    connect OpenRouter and allow a free model
                  </a>
                  .
                </p>
              )}
            </>
          )}
          <ErrorText>{error}</ErrorText>
          {owner && (
            <div className="flex items-center gap-3">
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </Button>
              <Saved show={saved} />
            </div>
          )}
        </form>
      )}
    </Card>
  );
}

/** Says when the crew default is not something this instance is signed in to, and what runs instead. */
function DefaultModelNotice({
  status,
  claudeSignedIn,
  saved,
}: {
  status: { usable: boolean; fallback: string | null };
  claudeSignedIn: boolean;
  saved: boolean;
}) {
  if (status.usable) return null;
  const pick = claudeSignedIn
    ? `Pick one you are signed in to, such as your ${providerLabel(CLAUDE_CODE_PROVIDER)}, and save.`
    : "Pick one you are signed in to and save, or add it on the Providers page.";
  return (
    <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100">
      {saved ? "This model is not set up on this instance" : "That model is not set up yet"}
      {status.fallback && saved
        ? `, so anyone on the default uses ${status.fallback} for now. `
        : ". "}
      {pick}
    </p>
  );
}

/** Owner: open the first-launch guide again (it skips the account step). */
function SetupGuide() {
  const user = useUser();
  const { setOnboarding } = useAuth();
  const t = useThemeText();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user.role !== "owner") return null;

  async function restart() {
    setBusy(true);
    setError(null);
    try {
      const { onboarding } = await api.updateOnboarding({ restart: true });
      setOnboarding(onboarding);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="mb-1 font-semibold">Setup guide</h2>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        {t(
          "Walk through the first-launch steps again: model, Captain, home, starter crew, notifications and the Shipyard. Everything you set up stays; each step can be skipped.",
        )}
      </p>
      <ErrorText>{error}</ErrorText>
      <Button onClick={() => void restart()} disabled={busy}>
        {busy ? "Opening…" : "Run the setup guide"}
      </Button>
    </Card>
  );
}

function MyAccount() {
  const user = useUser();
  const { setUser } = useAuth();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSaved, setPwSaved] = useState(false);

  async function saveName(e: FormEvent) {
    e.preventDefault();
    setNameError(null);
    setNameSaved(false);
    try {
      const { user: u } = await api.updateUser(user.id, { displayName: displayName.trim() });
      setUser(u);
      setNameSaved(true);
    } catch (err) {
      setNameError(errorMessage(err));
    }
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    setPwSaved(false);
    if (password !== confirm) {
      setPwError("Passwords do not match.");
      return;
    }
    setPwError(null);
    try {
      await api.updateUser(user.id, { password });
      setPassword("");
      setConfirm("");
      setPwSaved(true);
    } catch (err) {
      setPwError(errorMessage(err));
    }
  }

  return (
    <Card>
      <h2 className="mb-1 font-semibold">My account</h2>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        Signed in as {user.email} ({user.role}).
      </p>
      <form onSubmit={saveName} className="space-y-3">
        <TextField
          label="Display name"
          required
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <ErrorText>{nameError}</ErrorText>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={displayName.trim() === user.displayName}>
            Save name
          </Button>
          <Saved show={nameSaved} />
        </div>
      </form>
      <hr className="my-6 border-slate-200 dark:border-slate-800" />
      <form onSubmit={savePassword} className="space-y-3">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <TextField
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
        <ErrorText>{pwError}</ErrorText>
        <div className="flex items-center gap-3">
          <Button type="submit">Change password</Button>
          <Saved show={pwSaved} />
        </div>
      </form>
    </Card>
  );
}

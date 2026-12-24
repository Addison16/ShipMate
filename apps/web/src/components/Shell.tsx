import { type ReactNode, Suspense, useCallback, useEffect, useState } from "react";
import { useThemeText, useThemeWords, useUpdateAppearance } from "../appearance.js";
import { ApprovalsProvider } from "../approvals.js";
import { isAdmin, useAuth, useUser } from "../auth.js";
import { lazyPage, preloadWhenIdle } from "../lib/lazy-page.js";
import {
  activeNavId,
  canSee,
  MAIN_NAV,
  SETTINGS_HOME,
  settingsSectionFor,
  withWords,
} from "../lib/nav.js";
import { THEME_MODES } from "../lib/theme.js";
import { BridgePage } from "../pages/Bridge.js";
import { href, navigate, useRoute } from "../router.js";
import { TasksProvider } from "../tasks.js";
import { socket, useSocketState } from "../ws.js";
import { ApprovalTray } from "./ApprovalTray.js";
import { NavIcon } from "./icons.js";
import { BrandLogo } from "./Logo.js";
import { TabBar } from "./MobileNavigation.js";
import { PageError } from "./PageError.js";
import { QuickJump, QuickJumpButton, useQuickJumpShortcut } from "./QuickJump.js";
import { RunningAppsProvider } from "./RunningApps.js";
import { SettingsLayout } from "./SettingsLayout.js";
import { Toasts } from "./Toasts.js";
import { TopBarSlot } from "./TopBar.js";
import { UpdateNotice, useUpdateNotice } from "./UpdateNotice.js";
import { cx, focusRing, Loading, Page } from "./ui.js";
import { useMenuSwipe } from "./useMenuSwipe.js";

// Chat opens with the app; every other page is its own download.
const ApiKeysPage = lazyPage(async () => (await import("../pages/ApiKeys.js")).ApiKeysPage);
const AuditPage = lazyPage(async () => (await import("../pages/Audit.js")).AuditPage);
const ChatBridgesPage = lazyPage(
  async () => (await import("../pages/ChatBridges.js")).ChatBridgesPage,
);
const CrewPage = lazyPage(async () => (await import("../pages/Crew.js")).CrewPage);
const DiscordPage = lazyPage(async () => (await import("../pages/Discord.js")).DiscordPage);
const DocumentsPage = lazyPage(async () => (await import("../pages/Documents.js")).DocumentsPage);
const HealthPage = lazyPage(async () => (await import("../pages/Health.js")).HealthPage);
const ImportChatsPage = lazyPage(
  async () => (await import("../pages/ImportChats.js")).ImportChatsPage,
);
const ListsPage = lazyPage(async () => (await import("../pages/Lists.js")).ListsPage);
const McpPage = lazyPage(async () => (await import("../pages/Mcp.js")).McpPage);
const OpenRouterPage = lazyPage(
  async () => (await import("../pages/OpenRouter.js")).OpenRouterPage,
);
const PromptsPage = lazyPage(async () => (await import("../pages/Prompts.js")).PromptsPage);
const ProvidersPage = lazyPage(async () => (await import("../pages/Providers.js")).ProvidersPage);
const SettingsPage = lazyPage(async () => (await import("../pages/Settings.js")).SettingsPage);
const SharedAppsPage = lazyPage(
  async () => (await import("../pages/SharedApps.js")).SharedAppsPage,
);
const ShipyardPage = lazyPage(async () => (await import("../pages/Shipyard.js")).ShipyardPage);
const SkillsPage = lazyPage(async () => (await import("../pages/Skills.js")).SkillsPage);
const TodayPage = lazyPage(async () => (await import("../pages/Today.js")).TodayPage);
const UsagePage = lazyPage(async () => (await import("../pages/Usage.js")).UsagePage);
const UsersPage = lazyPage(async () => (await import("../pages/Users.js")).UsersPage);
const WatchesPage = lazyPage(async () => (await import("../pages/Watches.js")).WatchesPage);
const ServersPage = lazyPage(async () => (await import("../pages/Servers.js")).ServersPage);

function SocketDot() {
  const state = useSocketState();
  const label =
    state === "open" ? "Live" : state === "connecting" ? "Connecting…" : "Offline, retrying";
  return (
    <span className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
      <span
        aria-hidden="true"
        className={cx(
          "size-2 rounded-full transition-colors",
          state === "open"
            ? "animate-breathe bg-emerald-500"
            : state === "connecting"
              ? "bg-amber-400"
              : "bg-red-500",
        )}
      />
      {label}
    </span>
  );
}

// On short screens scroll the whole menu so the update and account controls leave room for links.
const navListClass = "relative flex-1 px-2 [@media(min-height:32rem)]:overflow-y-auto";

function NavLinks({ current, onNavigate }: { current: string; onNavigate?: () => void }) {
  const user = useUser();
  const words = useThemeWords();
  const items = [
    ...MAIN_NAV.filter((n) => canSee(user, n.access)).map((n) => withWords(n, words)),
    SETTINGS_HOME,
  ];
  return (
    <ul className="space-y-0.5">
      {items.map((n) => {
        const active = current === n.id;
        return (
          <li key={n.id}>
            <a
              href={href(n.path)}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cx(
                "group flex items-center gap-3 rounded-lg px-3 py-2 transition-[background-color,color,box-shadow] duration-200",
                focusRing,
                active
                  ? "bg-accent-600 text-white shadow-sm dark:bg-accent-500/20 dark:text-accent-100"
                  : "text-slate-700 hover:bg-accent-50 active:bg-accent-100 hover:text-accent-800 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-accent-200",
              )}
            >
              <span
                className={cx(
                  "transition-transform duration-200 group-hover:scale-110",
                  !active &&
                    "text-slate-500 group-hover:text-accent-600 dark:text-slate-400 dark:group-hover:text-accent-300",
                )}
              >
                <NavIcon name={n.icon} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{n.label}</span>
                <span
                  className={cx(
                    "block truncate text-xs",
                    active
                      ? "text-white/80 dark:text-accent-200/80"
                      : "text-slate-500 dark:text-slate-400",
                  )}
                >
                  {n.hint}
                </span>
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** Light, Dark or Auto, one click away; color themes live in Settings. */
function ModeToggle() {
  const user = useUser();
  const { update } = useUpdateAppearance();
  return (
    <div
      role="radiogroup"
      aria-label="Appearance"
      className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
    >
      {THEME_MODES.map((m) => {
        const on = user.preferences.themeMode === m.id;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a styled segmented control, not native radios
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={on}
            title={m.id === "auto" ? "Auto (follow this device)" : m.label}
            onClick={() => void update({ themeMode: m.id })}
            className={cx(
              "flex items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors",
              focusRing,
              on
                ? "bg-white text-accent-700 shadow-sm dark:bg-slate-950 dark:text-accent-300"
                : "text-slate-600 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100",
            )}
          >
            <NavIcon name={m.id} size={14} />
            {m.label}
          </button>
        );
      })}
    </div>
  );
}

function UserBox() {
  const user = useUser();
  const { logout } = useAuth();
  return (
    <div className="border-t border-slate-200 p-3 dark:border-slate-800">
      <div className="mb-2 min-w-0">
        <p className="truncate text-sm font-medium">{user.displayName}</p>
        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
          {user.email} · {user.role}
        </p>
      </div>
      <ModeToggle />
      <div className="mt-3 flex items-center justify-between">
        <SocketDot />
        <button
          type="button"
          onClick={() => void logout()}
          className={cx(
            "rounded px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
            focusRing,
          )}
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

/** `compact`: the name hides when a page title fills the phone top bar; the logo stays. */
function Brand({ compact }: { compact?: boolean }) {
  const words = useThemeWords();
  return (
    <a
      href={href("/bridge")}
      className={cx(
        "flex items-center gap-2.5 rounded-lg text-slate-900 dark:text-white",
        focusRing,
      )}
    >
      <span className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-accent-500 to-accent-700 text-white shadow-sm shadow-accent-900/20 transition-transform duration-300 ease-out hover:rotate-12">
        <BrandLogo size={20} />
      </span>
      <span
        className={cx(
          "truncate text-[17px] font-semibold tracking-tight",
          compact && "group-has-[[data-topbar-title]]/topbar:sr-only",
        )}
      >
        {words.appName}
      </span>
    </a>
  );
}

export function Shell() {
  const route = useRoute();
  const user = useUser();
  const [drawer, setDrawer] = useState(false);
  const [jump, setJump] = useState(false);
  const [topBarSlot, setTopBarSlot] = useState<HTMLElement | null>(null);
  const section = route[0] ?? "";
  const update = useUpdateNotice(section === "health");
  const notice = update && <UpdateNotice {...update} onNavigate={() => setDrawer(false)} />;
  const settingsSection = settingsSectionFor(route);
  const openJump = useCallback(() => {
    setDrawer(false);
    setJump(true);
  }, []);
  useQuickJumpShortcut(openJump);

  useEffect(() => {
    socket.start();
    return () => socket.stop();
  }, []);

  useEffect(() => {
    if (!section) navigate("/bridge");
  }, [section]);

  // The everyday places are ready before they are opened, and work offline once visited.
  useEffect(
    () =>
      preloadWhenIdle([TodayPage, ListsPage, WatchesPage, CrewPage, ShipyardPage, SettingsPage]),
    [],
  );

  const navigation = user.preferences.mobileNavigation;
  const menu = useMenuSwipe(drawer, setDrawer, navigation?.swipe ?? true);
  useEffect(() => {
    const close = () => setDrawer(false);
    window.addEventListener("hashchange", close);
    return () => window.removeEventListener("hashchange", close);
  }, []);

  let page: ReactNode;
  switch (section) {
    case "":
    case "bridge":
      page = <BridgePage conversationId={route[1] ?? null} />;
      break;
    case "today":
      page = <TodayPage />;
      break;
    case "crew":
      page = <CrewPage slug={route[1] ?? null} />;
      break;
    case "servers":
      page = user.role === "owner" ? <ServersPage hostId={route[1] ?? null} /> : <NotFound />;
      break;
    case "lists":
      page = <ListsPage listId={route[1] ?? null} />;
      break;
    case "watches":
      page = (
        <WatchesPage
          watchId={route[1] ?? null}
          runId={route[2] === "runs" ? (route[3] ?? null) : null}
          edit={route[2] === "edit"}
        />
      );
      break;
    case "shipyard":
      page = <ShipyardPage projectId={route[1] ?? null} tab={route[2] ?? null} />;
      break;
    case "discord":
      page = <DiscordPage />;
      break;
    case "bridges":
      page = <ChatBridgesPage tab={route[1] ?? null} />;
      break;
    case "skills":
      page = <SkillsPage skillId={route[1] ?? null} />;
      break;
    case "prompts":
      page = <PromptsPage />;
      break;
    case "shared-apps":
      page = <SharedAppsPage />;
      break;
    case "import":
      page = <ImportChatsPage />;
      break;
    case "keys":
      page = <ApiKeysPage />;
      break;
    case "documents":
      page = <DocumentsPage />;
      break;
    case "mcp":
      page = <McpPage />;
      break;
    case "audit":
      page = <AuditPage />;
      break;
    case "providers":
      page = <ProvidersPage />;
      break;
    case "openrouter":
      page = isAdmin(user) ? <OpenRouterPage /> : <NotFound />;
      break;
    case "usage":
      page = <UsagePage />;
      break;
    case "users":
      page = isAdmin(user) ? <UsersPage /> : <NotFound />;
      break;
    case "settings":
      page = <SettingsPage section={route[1] ?? ""} />;
      break;
    case "health":
      page = isAdmin(user) ? <HealthPage /> : <NotFound />;
      break;
    default:
      page = <NotFound />;
  }
  page = (
    <PageError key={section}>
      <Suspense
        fallback={
          <Page wide>
            <Loading />
          </Page>
        }
      >
        {page}
      </Suspense>
    </PageError>
  );
  // Settings screens other than the overview get the grouped settings list beside them.
  if (settingsSection)
    page = (
      <SettingsLayout current={settingsSection} updateAvailable={!!update}>
        {page}
      </SettingsLayout>
    );
  // Each place fades in when you arrive. Keyed by place, not by item, so moving between chats or
  // settings sections keeps the page (and its scroll) instead of replaying the animation.
  const pageKey = settingsSection ? "settings-section" : section;
  const activeNav = activeNavId(route);

  return (
    <ApprovalsProvider>
      <TasksProvider>
        <RunningAppsProvider>
          <TopBarSlot.Provider value={topBarSlot}>
            <div className="flex h-dvh flex-col bg-slate-50 text-slate-900 md:flex-row dark:bg-slate-950 dark:text-slate-100">
              {/* Top bar on narrow screens */}
              <header className="group/topbar flex items-center gap-1 border-b border-slate-200 bg-white px-4 pt-[calc(0.625rem+env(safe-area-inset-top))] pb-2.5 md:hidden dark:border-slate-800 dark:bg-slate-900">
                {/* Menu on the left, the side it slides in from. */}
                <button
                  type="button"
                  aria-label={update ? "Open navigation, update available" : "Open navigation"}
                  aria-expanded={drawer}
                  onClick={() => setDrawer(true)}
                  className={cx(
                    "relative -ml-2 rounded-md p-2 hover:bg-slate-100 dark:hover:bg-slate-800",
                    focusRing,
                  )}
                >
                  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                    <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.8" />
                  </svg>
                  {update && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1 right-1 size-2 rounded-full bg-accent-600 ring-2 ring-white dark:bg-accent-400 dark:ring-slate-900"
                    />
                  )}
                </button>
                {/* The open chat's name sits here (see TopBarTitle); otherwise it stays empty. */}
                <div ref={setTopBarSlot} className="min-w-0 flex-1" />
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label="Search"
                    onClick={openJump}
                    className={cx(
                      "rounded-md p-2 hover:bg-slate-100 dark:hover:bg-slate-800",
                      focusRing,
                    )}
                  >
                    <NavIcon name="search" size={20} />
                  </button>
                  <ApprovalTray variant="topbar" />
                  <div className="ml-1">
                    <Brand compact />
                  </div>
                </div>
              </header>

              {/* Drawer on narrow screens */}
              <dialog
                aria-label="Navigation"
                ref={menu}
                onCancel={() => setDrawer(false)}
                className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-transparent p-0 text-inherit backdrop:bg-transparent md:hidden"
              >
                {drawer && (
                  <>
                    <button
                      type="button"
                      aria-label="Dismiss menu"
                      tabIndex={-1}
                      className="slide-over-backdrop absolute inset-0 bg-slate-950/40"
                      onClick={() => setDrawer(false)}
                    />
                    <nav
                      aria-label="Main"
                      className="slide-over-panel absolute inset-y-0 left-0 flex w-64 max-w-[85vw] flex-col overflow-y-auto bg-white pt-[env(safe-area-inset-top)] pb-[var(--safe-bottom)] shadow-xl dark:bg-slate-900"
                    >
                      <div className="flex items-center justify-between px-4 py-3">
                        <Brand />
                        <button
                          type="button"
                          aria-label="Close navigation"
                          className={cx("grid size-11 place-items-center rounded-lg", focusRing)}
                          onClick={() => setDrawer(false)}
                        >
                          <NavIcon name="close" size={22} />
                        </button>
                      </div>
                      <div className={navListClass}>
                        <NavLinks current={activeNav} onNavigate={() => setDrawer(false)} />
                      </div>
                      <a
                        className={cx(
                          "mx-2 flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium text-accent-700 dark:text-accent-300",
                          focusRing,
                        )}
                        href={href("/settings/navigation")}
                        onClick={() => setDrawer(false)}
                      >
                        <NavIcon name="pencil" /> Edit shortcuts
                      </a>
                      {notice}
                      <UserBox />
                    </nav>
                  </>
                )}
              </dialog>

              {/* Sidebar on wide screens */}
              <nav
                aria-label="Main"
                className="hidden w-60 shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-white md:flex dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="space-y-3 px-3 py-4">
                  <div className="px-1">
                    <Brand />
                  </div>
                  <QuickJumpButton onOpen={openJump} />
                </div>
                <div className={navListClass}>
                  <NavLinks current={activeNav} />
                </div>
                {notice}
                <div className="px-2 pb-2">
                  <ApprovalTray variant="sidebar" />
                </div>
                <UserBox />
              </nav>

              <main className="relative min-h-0 min-w-0 flex-1 overflow-y-auto">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-accent-100/50 via-accent-50/20 to-transparent dark:from-accent-900/20 dark:via-accent-950/10"
                />
                <div key={pageKey} className="relative h-full animate-page-in">
                  {page}
                </div>
              </main>
              {/* Thumb-reach tabs on phones; an open chat keeps the whole height for the composer. */}
              {(navigation?.inChats || !(section === "bridge" && route[1])) && (
                <TabBar
                  current={activeNav}
                  section={settingsSection}
                  openMenu={() => setDrawer(true)}
                  openSearch={openJump}
                />
              )}
              {jump && <QuickJump onClose={() => setJump(false)} />}
              <Toasts />
            </div>
          </TopBarSlot.Provider>
        </RunningAppsProvider>
      </TasksProvider>
    </ApprovalsProvider>
  );
}

function NotFound() {
  const t = useThemeText();
  return (
    <div className="p-8 text-sm text-slate-500">
      Nothing here.{" "}
      <a className="text-accent-700 underline dark:text-accent-300" href={href("/bridge")}>
        {t("Back to the Bridge")}
      </a>
    </div>
  );
}

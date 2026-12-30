import type {
  ConversationDto,
  ConversationSearchResultDto,
  CrewDto,
  MessageDto,
  TaskDto,
} from "@shipmate/core";
import { singular } from "@shipmate/core";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { api, errorMessage } from "../api.js";
import { useCrewName, useThemeText, useThemeWords } from "../appearance.js";
import { useApprovals } from "../approvals.js";
import { useUser } from "../auth.js";
import { ApprovalCard } from "../components/ApprovalCard.js";
import {
  AttachButtons,
  discardPending,
  type PendingFile,
  PendingFiles,
  useComposerFiles,
} from "../components/Attachments.js";
import { Avatar } from "../components/Avatar.js";
import { ChatError } from "../components/ChatError.js";
import { ContextMeter, useChatContext } from "../components/ContextMeter.js";
import {
  ChatLanding,
  CrewPicker,
  CrewStrip,
  directCandidates,
  useDraft,
} from "../components/CrewChat.js";
import { NavIcon } from "../components/icons.js";
import { PeopleDialog } from "../components/PeopleDialog.js";
import { PetDock } from "../components/Pet.js";
import { RunningAppsList, useRunningApps } from "../components/RunningApps.js";
import { ShareDialog } from "../components/ShareDialog.js";
import { SidePanel } from "../components/SidePanel.js";
import { SidePanelProvider, useSidePanel } from "../components/SidePanelContext.js";
import { SlashMenu, slashItems } from "../components/SlashMenu.js";
import { TaskBanner, TasksSheet, TasksStrip, TaskTag } from "../components/Tasks.js";
import { TimelineView } from "../components/Timeline.js";
import { TopBarTitle } from "../components/TopBar.js";
import {
  Badge,
  Button,
  cx,
  EmptyState,
  ErrorText,
  focusRing,
  IconButton,
  Loading,
} from "../components/ui.js";
import { MicButton, speaker, useHandsFree, useVoiceStatus } from "../components/Voice.js";
import { appVersions } from "../lib/chat-apps.js";
import { chatFileName, chatMarkdown, saveTextFile } from "../lib/chat-export.js";
import { formatTime } from "../lib/format.js";
import { enterAddsLine } from "../lib/keyboard.js";
import { dockPets } from "../lib/pets.js";
import { chatStarters, matchPrompts, promptsApi, slashQuery } from "../lib/prompts.js";
import { splitHighlights } from "../lib/search.js";
import { surfaceLabel } from "../lib/shipyard.js";
import { taskInChat, tasksOf } from "../lib/tasks.js";
import { initialTimeline, messageKey, steeringStream, timelineReducer } from "../lib/timeline.js";
import { useModelResource, useResource } from "../lib/useResource.js";
import { href, navigate } from "../router.js";
import { useTasks } from "../tasks.js";
import { socket, useServerEvents, useSocketState } from "../ws.js";

function conversationTitle(
  c: ConversationDto,
  crew: CrewDto[],
  crewName: (name: string) => string,
  t: (text: string) => string,
): string {
  if (c.title) return c.title;
  if (c.kind === "direct") {
    const member = crew.find((m) => m.slug === c.crewSlug);
    return member ? crewName(member.name) : (c.crewSlug ?? t("Crew member"));
  }
  return "New chat";
}

/** Project names for conversations that work in a Shipyard project; fetched only when needed. */
function useProjectNames(needed: boolean): Map<string, string> {
  const projects = useResource(
    () => (needed ? api.getShipyard().then((r) => r.projects) : Promise.resolve([])),
    [needed],
  );
  return new Map((projects.data ?? []).map((p) => [p.id, p.name]));
}

function LockGlyph() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

const IMPORT_NAMES: Record<string, string> = { chatgpt: "ChatGPT", claude: "Claude" };

function ConversationTags({
  c,
  projectNames,
  linkProject,
}: {
  c: ConversationDto;
  projectNames: Map<string, string>;
  linkProject?: boolean;
}) {
  const words = useThemeWords();
  const t = useThemeText();
  // A watch's run is labelled with the theme's word for watches, in the singular.
  const surface = c.surface === "watch" ? singular(words.watches) : surfaceLabel(c.surface);
  const projectName = c.projectId ? (projectNames.get(c.projectId) ?? "Project") : null;
  return (
    <>
      {surface && <Badge tone={c.surface === "discord" ? "accent" : "neutral"}>{surface}</Badge>}
      {c.importedFrom && <Badge>From {IMPORT_NAMES[c.importedFrom] ?? "another app"}</Badge>}
      {c.private && <Badge tone="accent">Private</Badge>}
      {c.shared && <Badge tone="accent">Shared</Badge>}
      {c.group && <Badge tone="accent">Group</Badge>}
      {c.projectId &&
        (linkProject ? (
          <a
            href={href(`/shipyard/${c.projectId}`)}
            title={t("Open the project in the Shipyard")}
            className={cx(
              "inline-flex min-w-0 max-w-40 items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 hover:underline dark:bg-amber-900/50 dark:text-amber-100",
              focusRing,
            )}
          >
            <span className="truncate">{projectName}</span>
          </a>
        ) : (
          <span className="inline-flex min-w-0 max-w-40 items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/50 dark:text-amber-100">
            <span className="truncate">{projectName}</span>
          </span>
        ))}
    </>
  );
}

/** Thread header buttons: a 36px square tap target until 2xl, a labelled button from there. */
const headerAction = "shrink-0 max-2xl:size-9 max-2xl:p-0";

export function BridgePage({ conversationId }: { conversationId: string | null }) {
  const conversations = useResource(() => api.listConversations().then((r) => r.conversations));
  const crew = useResource(() => api.listCrew().then((r) => r.crew));
  const models = useModelResource(() => api.listModels().then((r) => r.models));
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [picking, setPicking] = useState(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const search = useConversationSearch();
  // Archived chats are folded away under the list until asked for.
  const [showArchived, setShowArchived] = useState(false);
  const archivedCount = (conversations.data ?? []).filter((c) => c.archived).length;
  const shown = (conversations.data ?? []).filter((c) => showArchived || !c.archived);

  useServerEvents((ev) => {
    if (ev.type === "crew_changed") void crew.reload();
    // Added to, or taken out of, a group chat.
    if (ev.type === "chats_changed") void conversations.reload();
    if (ev.type === "message") {
      // Titles and ordering change as messages land; refetch the list, debounced.
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => void conversations.reload(), 400);
    }
  });
  useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    },
    [],
  );

  const crewList = crew.data ?? [];
  // A Captain on Claude Code, Codex, Cursor or Gemini CLI answers without a provider.
  const captainOnCli = crewList.some((m) => m.captain && m.backend !== "opencode");
  const noModels = models.data !== null && !models.data.some((m) => m.available) && !captainOnCli;
  const current =
    conversations.data?.find((c) => c.id === conversationId) ??
    search.results?.find((r) => r.conversation.id === conversationId)?.conversation ??
    null;
  const projectNames = useProjectNames(
    conversations.data?.some((c) => c.projectId !== null) ?? false,
  );
  // A background task has a chat of its own, which is not in the list: reached from its card.
  const tasks = useTasks();
  const task = conversationId && !current ? taskInChat(tasks, conversationId) : null;

  async function createBridge(isPrivate = false) {
    setCreating(true);
    setCreateError(null);
    try {
      const { conversation } = await api.createConversation({
        kind: "bridge",
        ...(isPrivate ? { private: true } : {}),
      });
      opened(conversation);
      navigate(`/bridge/${conversation.id}`);
    } catch (err) {
      setCreateError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  /** Put a just-opened conversation at the top of the list (once). */
  /**
   * Show a just-opened conversation in the list. A reopened one stays where it is (keeping its
   * preview, which only the list carries); a new one goes first after the pinned ones.
   */
  function opened(conversation: ConversationDto) {
    const list = conversations.data ?? [];
    if (list.some((x) => x.id === conversation.id)) {
      conversations.setData(
        list.map((x) => (x.id === conversation.id ? { ...conversation, preview: x.preview } : x)),
      );
      return;
    }
    const at = list.findIndex((x) => !x.pinned);
    const i = at < 0 ? list.length : at;
    conversations.setData([...list.slice(0, i), conversation, ...list.slice(i)]);
  }

  const canDirect = directCandidates(crewList).length > 0;
  // An app stops with its chat when the chat is deleted or ended here. (Not being in the chat
  // list proves nothing: task chats and chats from other places are not in it.)
  const stopChat = useRunningApps()?.stopChat;
  const crewName = useCrewName();
  const t = useThemeText();
  const captainName = crewName(crewList.find((m) => m.captain)?.name ?? "Captain");

  return (
    <div className="flex h-full min-h-0 flex-col">
      {noModels && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100">
          No AI model is set up yet, so nothing can answer.{" "}
          <a href={href("/providers")} className="font-medium underline underline-offset-2">
            Set up a provider
          </a>
          .
        </div>
      )}
      <SidePanelProvider scope={conversationId ?? ""}>
        <ChatLayout>
          <aside
            className={cx(
              "w-full shrink-0 flex-col border-r border-slate-200 bg-white md:flex md:w-72 dark:border-slate-800 dark:bg-slate-900",
              conversationId ? "hidden" : "flex",
            )}
            aria-label="Conversations"
          >
            <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  className="flex-1"
                  disabled={creating}
                  onClick={() => void createBridge()}
                >
                  New chat
                </Button>
                {canDirect && (
                  <Button
                    disabled={creating}
                    title="Chat with one of them yourself"
                    aria-haspopup="dialog"
                    onClick={() => setPicking(true)}
                  >
                    Chat with…
                  </Button>
                )}
              </div>
              <button
                type="button"
                disabled={creating}
                title="Deleted when you end it or after an hour without use. Agents cannot save anything from it."
                onClick={() => void createBridge(true)}
                className={cx(
                  "flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
                  focusRing,
                )}
              >
                <LockGlyph />
                Private chat
              </button>
              <ErrorText>{createError}</ErrorText>
              <CrewStrip
                crew={crewList}
                creating={creating}
                onNewBridge={() => void createBridge()}
                onOpened={opened}
              />
              <RunningAppsList
                chatTitle={(id) => {
                  const c = conversations.data?.find((x) => x.id === id);
                  return c ? conversationTitle(c, crewList, crewName, t) : null;
                }}
              />
              <div className="relative">
                <label htmlFor="conv-search" className="sr-only">
                  Search conversations
                </label>
                <input
                  id="conv-search"
                  type="search"
                  value={search.query}
                  onChange={(e) => search.setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") search.setQuery("");
                  }}
                  placeholder="Search conversations"
                  className={cx(
                    "w-full rounded-md border border-control bg-white px-3 py-2 text-sm dark:bg-slate-900",
                    focusRing,
                  )}
                />
              </div>
            </div>
            {search.active ? (
              <SearchResults
                search={search}
                conversationId={conversationId}
                crewList={crewList}
                projectNames={projectNames}
              />
            ) : (
              <div className="relative min-h-0 flex-1 overflow-y-auto p-2 md:pb-[calc(0.5rem+var(--safe-bottom))]">
                {conversations.error && <ErrorText>{conversations.error}</ErrorText>}
                {conversations.data?.length === 0 && (
                  <p className="p-3 text-sm text-slate-500 dark:text-slate-400">
                    No conversations yet. Start a new chat.
                  </p>
                )}
                <ul className="stagger space-y-0.5">
                  {shown.map((c, i, all) => (
                    <li key={c.id}>
                      {c.pinned && i === 0 && <ListLabel>Pinned</ListLabel>}
                      {!c.pinned && !c.archived && i > 0 && all[i - 1]?.pinned && (
                        <ListLabel>Recent</ListLabel>
                      )}
                      {c.archived && !all[i - 1]?.archived && <ListLabel>Archived</ListLabel>}
                      <ConversationRow
                        c={c}
                        title={conversationTitle(c, crewList, crewName, t)}
                        who={withWhom(c, crewList, captainName, crewName, t)}
                        active={c.id === conversationId}
                        projectNames={projectNames}
                        onRenamed={(next) =>
                          conversations.setData(
                            (conversations.data ?? []).map((x) => (x.id === next.id ? next : x)),
                          )
                        }
                        onPinned={() => void conversations.reload()}
                        onDeleted={() => {
                          stopChat?.(c.id);
                          conversations.setData(
                            (conversations.data ?? []).filter((x) => x.id !== c.id),
                          );
                          if (c.id === conversationId) navigate("/bridge");
                        }}
                      />
                    </li>
                  ))}
                </ul>
                {archivedCount > 0 && (
                  <button
                    type="button"
                    aria-expanded={showArchived}
                    onClick={() => setShowArchived((v) => !v)}
                    className={cx(
                      "mt-1 w-full rounded-md px-3 py-2.5 text-left text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
                      focusRing,
                    )}
                  >
                    {showArchived ? "Hide archived" : `Show archived (${archivedCount})`}
                  </button>
                )}
              </div>
            )}
          </aside>

          <section
            className={cx("min-w-0 flex-1 flex-col", conversationId ? "flex" : "hidden md:flex")}
          >
            {conversationId ? (
              <Thread
                key={conversationId}
                conversationId={conversationId}
                conversation={current}
                title={
                  current ? conversationTitle(current, crewList, crewName, t) : (task?.title ?? "")
                }
                crew={crewList}
                task={task}
                member={
                  task
                    ? (crewList.find((m) => m.slug === task.crew.slug) ?? null)
                    : current?.kind === "direct"
                      ? (crewList.find((m) => m.slug === current.crewSlug) ?? null)
                      : current?.kind === "bridge"
                        ? (crewList.find((m) => m.captain) ?? null)
                        : null
                }
                tags={
                  current ? (
                    <ConversationTags c={current} projectNames={projectNames} linkProject />
                  ) : null
                }
                onRenamed={(c) =>
                  conversations.setData(
                    (conversations.data ?? []).map((x) => (x.id === c.id ? c : x)),
                  )
                }
                onPinned={() => void conversations.reload()}
                onDeleted={() => {
                  if (conversationId) stopChat?.(conversationId);
                  conversations.setData(
                    (conversations.data ?? []).filter((x) => x.id !== conversationId),
                  );
                  navigate("/bridge");
                }}
              />
            ) : (
              <div className="relative min-h-0 flex-1 overflow-y-auto">
                <ChatLanding
                  crew={crewList}
                  conversations={conversations.data}
                  creating={creating}
                  onNewBridge={() => void createBridge()}
                  onOpened={opened}
                />
              </div>
            )}
          </section>
          <SidePanel />
        </ChatLayout>
      </SidePanelProvider>
      <CrewPicker
        open={picking}
        onClose={() => setPicking(false)}
        crew={crewList}
        conversations={conversations.data}
        onOpened={opened}
      />
    </div>
  );
}

/**
 * One chat in the list, with pin, rename and delete right on the row so nobody has to open a
 * chat to find them. Chats from other apps or watches are read-only and only get delete.
 */
/**
 * The chat list and the open chat. With something open beside the chat, the list gives up its
 * room on all but the widest screens. (A class, not `:has()`: that made browsers restyle the
 * whole chat on every keystroke.)
 */
function ChatLayout({ children }: { children: ReactNode }) {
  const panelOpen = !!useSidePanel()?.open;
  return (
    <div className={cx("flex min-h-0 flex-1", panelOpen && "max-2xl:[&>aside]:hidden")}>
      {children}
    </div>
  );
}

function ConversationRow({
  c,
  title,
  who,
  active,
  projectNames,
  onRenamed,
  onPinned,
  onDeleted,
}: {
  c: ConversationDto;
  title: string;
  /** Who the chat is with: its crew member, or the Captain. */
  who: string;
  active: boolean;
  projectNames: Map<string, string>;
  onRenamed: (c: ConversationDto) => void;
  onPinned: () => void;
  onDeleted: () => void;
}) {
  const words = useThemeWords();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Someone else's group chat: reading and writing only.
  const editable = c.surface === "web" && c.mine;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function saveTitle(e: FormEvent) {
    e.preventDefault();
    if (renaming === null) return;
    void run(async () => {
      const { conversation } = await api.renameConversation(c.id, renaming.trim());
      onRenamed(conversation);
      setRenaming(null);
    });
  }

  if (renaming !== null) {
    return (
      <form
        onSubmit={saveTitle}
        className="space-y-1.5 rounded-md bg-slate-100 p-2 dark:bg-slate-800"
      >
        <label htmlFor={`rename-${c.id}`} className="sr-only">
          Chat name
        </label>
        <input
          id={`rename-${c.id}`}
          // biome-ignore lint/a11y/noAutofocus: the user just pressed Rename on this row
          autoFocus
          value={renaming}
          placeholder={title}
          maxLength={200}
          onChange={(e) => setRenaming(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setRenaming(null);
          }}
          className={cx(
            "w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900",
            focusRing,
          )}
        />
        <ErrorText>{error}</ErrorText>
        <div className="flex gap-1.5">
          <Button size="sm" type="submit" variant="primary" disabled={busy}>
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div
      className={cx(
        "relative rounded-md transition-colors duration-150",
        active
          ? "bg-accent-700/10 dark:bg-accent-400/10"
          : "hover:bg-slate-100 active:bg-slate-200/70 dark:hover:bg-slate-800 dark:active:bg-slate-700/70",
      )}
    >
      <a
        href={href(`/bridge/${c.id}`)}
        aria-current={active ? "page" : undefined}
        className={cx("flex items-start gap-2.5 rounded-md px-2.5 py-2", focusRing)}
      >
        <Avatar name={who} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1 text-sm font-medium">
              {c.pinned && <PinGlyph />}
              <span className="truncate">{title}</span>
            </span>
            <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">
              {formatTime(c.updatedAt)}
            </span>
          </span>
          {c.preview && (
            <span className="mt-0.5 block truncate text-xs text-slate-600 dark:text-slate-300">
              {c.preview}
            </span>
          )}
          <span className="mt-0.5 flex min-h-9 min-w-0 flex-wrap items-center gap-1.5 pr-32 text-xs sm:min-h-7 sm:pr-24 text-slate-500 dark:text-slate-400">
            {c.kind === "bridge" ? `${words.bridge} · ${who}` : `Direct · ${who}`}
            <ConversationTags c={c} projectNames={projectNames} />
            <TaskTag conversationId={c.id} />
          </span>
        </span>
      </a>
      <div className="absolute right-1.5 bottom-1.5 flex items-center gap-0.5">
        {editable && (
          <>
            <IconButton
              icon="pin"
              label={c.pinned ? `Unpin ${title}` : `Pin ${title}`}
              active={c.pinned}
              aria-pressed={c.pinned}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.pinConversation(c.id, !c.pinned);
                  onPinned();
                })
              }
            />
            <IconButton
              icon="pencil"
              label={`Rename ${title}`}
              disabled={busy}
              onClick={() => setRenaming(c.title ?? "")}
            />
          </>
        )}
        <IconButton
          icon="trash"
          label={`Delete ${title}`}
          tone="danger"
          disabled={busy}
          onClick={() => {
            if (!window.confirm(`Delete "${title}"? This cannot be undone.`)) return;
            void run(async () => {
              await api.deleteConversation(c.id);
              onDeleted();
            });
          }}
        />
      </div>
      {error && (
        <p role="alert" className="px-3 pb-2 text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

function Thread({
  conversationId,
  conversation,
  title,
  crew,
  task,
  member,
  tags,
  onRenamed,
  onPinned,
  onDeleted,
}: {
  conversationId: string;
  conversation: ConversationDto | null;
  /** Set when this is a background task's own chat. */
  task: TaskDto | null;
  title: string;
  /** Everyone aboard, for the pets of crew members currently replying. */
  crew: CrewDto[];
  /** Who answers here: the crew member of a direct chat, or the Captain. */
  member: CrewDto | null;
  tags: ReactNode;
  onRenamed: (c: ConversationDto) => void;
  onPinned: () => void;
  onDeleted: () => void;
}) {
  const words = useThemeWords();
  const crewName = useCrewName();
  const t = useThemeText();
  const user = useUser();
  const socketState = useSocketState();
  // Chats from Discord, Telegram or Slack (opened from search) are shown, not continued. A
  // watch's run can be answered: the crew member who ran it still has its context.
  const readOnly =
    conversation !== null && conversation.surface !== "web" && conversation.surface !== "watch";
  const [state, dispatch] = useReducer(timelineReducer, initialTimeline);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useDraft(conversationId);
  const [resetting, setResetting] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [people, setPeople] = useState(false);
  /** Whether older messages remain on the server; null until the first load. */
  const [more, setMore] = useState<boolean | null>(null);
  /** The first message on screen; loaded ones before it wait behind "Show earlier messages". */
  const [firstShown, setFirstShown] = useState<string | null>(null);
  const earlierLoaded = firstShown ? state.items.findIndex((it) => it.key === firstShown) : 0;
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  /** Messages typed while a reply was still coming. They send themselves in order, one after
   *  another: each waits for the reply to the one before it. */
  const [queued, setQueued] = useState<QueuedMessage[]>([]);
  const queueId = useRef(0);
  const [steering, setSteering] = useState(false);
  const steerId = steeringStream(state, user.id);
  /** A queued message went out and its reply has not started yet; the next one waits for it. */
  const [queueSent, setQueueSent] = useState(false);
  /** The scroll height before older messages were added above, to keep the view in place. */
  const heightBefore = useRef<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const approvals = useApprovals();
  // Pending approvals restored from the server (not seen arriving live) go at the end. Those of
  // a background task also show here, in the chat the task came from.
  const restoredApprovals = approvals.pending.filter(
    (a) =>
      (a.conversationId === conversationId || a.parentConversationId === conversationId) &&
      !state.items.some((it) => it.kind === "approval" && it.approval.id === a.id),
  );
  const tasks = useTasks();
  const loadTasks = tasks.loadChat;
  const hasTasks = !task && tasksOf(tasks, conversationId).length > 0;
  const [showTasks, setShowTasks] = useState(false);
  // One crew member answers here: a direct chat, or a task's own chat.
  const direct = conversation?.kind === "direct" || task !== null;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const files = useComposerFiles(conversationId);
  const chatContext = useChatContext(conversationId);

  useServerEvents((event) => dispatch({ type: "event", event }));

  const voice = useVoiceStatus();
  const [handsFree, setHandsFree] = useHandsFree();
  // Hands-free: crew replies in this conversation are read aloud as they arrive.
  useServerEvents((event) => {
    if (!handsFree || !voice || event.type !== "message") return;
    if (event.conversationId !== conversationId || event.message.author.kind !== "crew") return;
    void speaker.speak(event.message.id, event.message.content, voice.tts);
  });
  useEffect(() => () => speaker.stop(), []);

  // Whether the last load ran with the socket open; a reply saved before the socket opened
  // reaches neither that load nor the socket, so the first open loads again.
  const loadedLive = useRef(false);
  const opened = useRef(false);
  const load = useCallback(async () => {
    loadedLive.current = socket.state === "open";
    dispatch({ type: "open", conversationId });
    setLoadError(null);
    void loadTasks(conversationId);
    try {
      const page = await api.listMessages(conversationId, { limit: PAGE_SIZE });
      dispatch({ type: "loaded", conversationId, messages: page.messages });
      if (!opened.current) {
        opened.current = true;
        const first = page.messages.at(-FIRST_SHOWN);
        if (first && first !== page.messages[0]) setFirstShown(messageKey(first.id));
      }
      // Only the first load decides; a reload must not hide a "Show earlier" already in use.
      setMore((was) => was ?? page.more === true);
      // The crew may still be working (they carry on while the page is closed): catch up.
      socket.send({ type: "watch", conversationId });
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, [conversationId, loadTasks]);

  useEffect(() => {
    void load();
  }, [load]);

  // Back on the page (another app, a locked phone): show what the crew did meanwhile, even when
  // the socket still looks open but the phone quietly dropped it.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  // Reload after a reconnect so nothing persisted while offline is missed.
  const seenOpen = useRef(false);
  const dropped = useRef(false);
  useEffect(() => {
    if (socketState === "open") {
      if (dropped.current || !loadedLive.current) void load();
      else socket.send({ type: "watch", conversationId });
      dropped.current = false;
      seenOpen.current = true;
    } else if (seenOpen.current) {
      dropped.current = true;
    }
  }, [socketState, load, conversationId]);

  const pets = readOnly ? [] : dockPets(state.items, crew, member);
  // Pets fade back while someone reads further up, so they never sit on top of what is read.
  const [readingBack, setReadingBack] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever the items (or the room left for pets) change
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && heightBefore.current !== null) {
      // Older messages arrived above: stay on the message the person was reading.
      el.scrollTop += el.scrollHeight - heightBefore.current;
      heightBefore.current = null;
      return;
    }
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [state.items, firstShown, restoredApprovals.length, pets.length > 0]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Apps the crew wrote here, for their versions, and the message box for "Change…" and "Fix it".
  const panel = useSidePanel();
  const setApps = panel?.setApps;
  const setComposer = panel?.setComposer;
  const openApp = panel?.openApp;
  // A streaming reply changes the items many times a second; saved replies are only read for
  // apps again when one of them changed.
  const saved = useRef<MessageDto[]>([]);
  const replies = state.items.flatMap((it) =>
    it.kind === "message" && it.message.author.kind === "crew" ? [it.message] : [],
  );
  if (replies.length !== saved.current.length || replies.some((m, i) => m !== saved.current[i])) {
    saved.current = replies;
  }
  const savedReplies = saved.current;
  const versions = useMemo(
    () => appVersions(savedReplies.map((m) => ({ id: m.id, text: m.content, meta: m.meta }))),
    [savedReplies],
  );
  useEffect(() => setApps?.(versions), [versions, setApps]);
  useEffect(() => {
    setComposer?.((next) => {
      setText(next);
      requestAnimationFrame(() => {
        const box = inputRef.current;
        box?.focus();
        box?.setSelectionRange(next.length, next.length);
      });
    });
    return () => setComposer?.(null);
  }, [setComposer, setText]);
  // A new app (or a new version) opens by itself beside the chat on a wide screen.
  useServerEvents((event) => {
    if (event.type !== "message" || event.conversationId !== conversationId) return;
    if (event.message.author.kind !== "crew" || !openApp) return;
    const fresh = appVersions([
      { id: event.message.id, text: event.message.content, meta: event.message.meta },
    ]).at(-1);
    if (!user.preferences.appsOpenThemselves) return;
    if (fresh && window.matchMedia("(min-width: 1024px)").matches) openApp(fresh);
  });

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setReadingBack(!stick.current);
  }

  async function showEarlier() {
    if (earlierLoaded > 0) {
      heightBefore.current = scroller.current?.scrollHeight ?? null;
      stick.current = false;
      setFirstShown(null);
      return;
    }
    const first = state.items.find((it) => it.kind === "message");
    if (first?.kind !== "message" || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const page = await api.listMessages(conversationId, {
        limit: PAGE_SIZE,
        before: first.message.id,
      });
      heightBefore.current = scroller.current?.scrollHeight ?? null;
      stick.current = false;
      dispatch({ type: "earlier", conversationId, messages: page.messages });
      setMore(page.more === true);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoadingEarlier(false);
    }
  }

  // Queued messages go out one at a time, each as soon as the reply before it has ended.
  useEffect(() => {
    if (state.busy) {
      if (queueSent) setQueueSent(false);
      return;
    }
    if (!queued.length || queueSent || steering || resetting || socketState !== "open") return;
    const [next, ...rest] = queued;
    if (!next) return;
    // A queued /new starts fresh, as it would have if typed once the reply was done.
    if (next.text === "/new" && !next.files.length) {
      setQueued(rest);
      void startFresh();
      return;
    }
    const ids = next.files.map((f) => f.attachment?.id as string);
    const attachments = ids.length ? { attachments: ids } : {};
    if (!socket.send({ type: "send", conversationId, text: next.text, ...attachments })) return;
    for (const f of next.files) if (f.preview) URL.revokeObjectURL(f.preview);
    setQueued(rest);
    setSendError(null);
    stick.current = true;
    setQueueSent(true);
  });

  // The server says the reply has started within a moment; if it never does (the message was
  // refused, say), stop waiting so the rest of the queue is not stuck.
  useEffect(() => {
    if (!queueSent) return;
    const timer = setTimeout(() => setQueueSent(false), 15_000);
    return () => clearTimeout(timer);
  }, [queueSent]);

  /** Keep what is typed, and any files with it, to send once the replies before it are done. */
  function sendNext() {
    const body = text.trim();
    if (steering || files.uploading || (!body && !files.ids.length)) return;
    queueId.current += 1;
    const item = { id: queueId.current, text: body, files: files.take() };
    setQueued((was) => [...was, item]);
    setText("");
  }

  function editQueued(item: QueuedMessage) {
    setQueued((was) => was.filter((q) => q.id !== item.id));
    setText((t) => (t.trim() ? `${item.text}\n\n${t}` : item.text));
    files.restore(item.files);
    inputRef.current?.focus();
  }

  /** Keep the draft or queued message until the server accepts it for this exact reply. */
  async function steer(item?: QueuedMessage) {
    const draft = item?.text ?? text;
    if (steering || !steerId || !canSteer(draft, item?.files ?? files.items)) return;
    setSteering(true);
    setSendError(null);
    try {
      const { message } = await api.steer(conversationId, steerId, draft.trim());
      dispatch({ type: "event", event: { type: "message", conversationId, message } });
      if (item) setQueued((was) => was.filter((q) => q.id !== item.id));
      else setText((current) => (current === draft ? "" : current));
      stick.current = true;
    } catch (err) {
      // A lost acknowledgement must never send the same direction again as a new request.
      if (item) editQueued(item);
      setSendError(errorMessage(err));
    } finally {
      setSteering(false);
    }
  }

  async function saveAsFile() {
    try {
      // The whole chat, not only the pages loaded so far.
      const { messages } = await api.listMessages(conversationId);
      saveTextFile(
        chatFileName(title),
        chatMarkdown(title, messages, { selfId: user.id, crewName }),
      );
    } catch (err) {
      setSendError(errorMessage(err));
    }
  }

  async function toggleArchive() {
    if (!conversation) return;
    try {
      await api.archiveConversation(conversationId, !conversation.archived);
      onPinned();
    } catch (err) {
      setSendError(errorMessage(err));
    }
  }

  /** The crew forget the chat so far; the messages stay, below a divider. */
  async function startFresh() {
    if (state.busy || resetting) return;
    setResetting(true);
    try {
      const { message } = await api.resetConversation(conversationId);
      chatContext.clear();
      // Shown now even if the live event never arrives (socket down); duplicates are dropped.
      dispatch({ type: "event", event: { type: "message", conversationId, message } });
      setSendError(null);
      stick.current = true;
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setResetting(false);
    }
  }

  /** `spoken`: text from the mic in hands-free mode, sent as is (with any attached files). */
  function send(e?: FormEvent, spoken?: string) {
    e?.preventDefault();
    if (steering) return;
    const body = (spoken ?? text).trim();
    // Typing /new on its own starts fresh, like the button.
    if (spoken === undefined && body === "/new" && !files.ids.length) {
      setText("");
      void startFresh();
      return;
    }
    if ((!body && !files.ids.length) || state.busy || files.uploading) return;
    const attachments = files.ids.length ? { attachments: files.ids } : {};
    if (!socket.send({ type: "send", conversationId, text: body, ...attachments })) {
      setSendError("Not connected to the server. Your message was not sent; try again shortly.");
      return;
    }
    setSendError(null);
    if (spoken === undefined) setText("");
    files.clear();
    stick.current = true;
  }

  // The first words of a message get the agent ready, so its reply starts sooner after Send. Once
  // every few minutes is plenty: the server keeps it open for that long.
  const warmed = useRef(0);
  const typing = !readOnly && !state.busy && text.trim() !== "";
  useEffect(() => {
    if (!typing || socketState !== "open" || Date.now() - warmed.current < 4 * 60_000) return;
    if (socket.send({ type: "warm", conversationId })) warmed.current = Date.now();
  }, [typing, socketState, conversationId]);

  // Try again and Edit are offered when a message could be sent right now.
  const canResend = !readOnly && !state.busy && socketState === "open";

  // The "/" menu: /new and the saved prompts, while the message is only "/…".
  const savedPrompts = useResource(() => promptsApi.list().then((r) => r.prompts));
  const [slashAt, setSlashAt] = useState(0);
  const [slashClosed, setSlashClosed] = useState(false);
  const query = readOnly ? null : slashQuery(text);
  const slash =
    query === null || slashClosed
      ? []
      : slashItems(query, matchPrompts(savedPrompts.data ?? [], query), {
          startFresh: () => {
            setText("");
            void startFresh();
          },
          use: (body) => {
            setText(body);
            inputRef.current?.focus();
          },
        });
  const slashActive = Math.min(slashAt, Math.max(0, slash.length - 1));
  useEffect(() => {
    if (query === null) setSlashClosed(false);
    setSlashAt(0);
  }, [query]);

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (slash.length && !e.nativeEvent.isComposing) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setSlashAt((slashActive + step + slash.length) % slash.length);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlashClosed(true);
        return;
      }
      // Enter or Tab picks the highlighted row; a typed "/new" still sends as before.
      if ((e.key === "Enter" && !e.shiftKey && !enterAddsLine()) || e.key === "Tab") {
        const item = slash[slashActive];
        if (item && !(item.key === "new" && text.trim() === "/new")) {
          e.preventDefault();
          item.pick();
          return;
        }
      }
    }
    // On a touch keyboard there is no Shift+Enter, so Enter makes a new line and Send sends.
    if (enterAddsLine()) return;
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (state.busy) sendNext();
      else send();
    }
  }

  async function saveTitle(e: FormEvent) {
    e.preventDefault();
    if (renaming === null) return;
    try {
      const { conversation: c } = await api.renameConversation(conversationId, renaming.trim());
      onRenamed(c);
      setRenaming(null);
    } catch (err) {
      setSendError(errorMessage(err));
    }
  }

  async function togglePin() {
    if (!conversation) return;
    try {
      await api.pinConversation(conversationId, !conversation.pinned);
      onPinned();
    } catch (err) {
      setSendError(errorMessage(err));
    }
  }

  async function remove() {
    const ask = conversation?.private
      ? "End this private chat? It is deleted right away."
      : "Delete this conversation? This cannot be undone.";
    if (!window.confirm(ask)) return;
    try {
      await api.deleteConversation(conversationId);
      onDeleted();
    } catch (err) {
      setSendError(errorMessage(err));
    }
  }

  const rows = Math.min(8, Math.max(1, text.split("\n").length));
  const subtitle = member
    ? direct
      ? `${crewName(member.name)} · ${t(member.role)}`
      : `${crewName(member.name)} · brings in the right ${words.crewMember}`
    : null;

  return (
    <>
      <div className="relative flex items-center border-b border-slate-200 bg-white py-2 min-[350px]:gap-1 min-[350px]:px-1 max-lg:flex-wrap lg:gap-2 lg:px-3 dark:border-slate-800 dark:bg-slate-900">
        <a
          href={href(task ? `/bridge/${task.parentConversationId}` : "/bridge")}
          className={cx(
            "rounded px-2 py-1 text-sm text-slate-600 hover:bg-slate-100 md:hidden dark:text-slate-300 dark:hover:bg-slate-800",
            focusRing,
          )}
        >
          ← <span className="max-[370px]:sr-only">Back</span>
        </a>
        {renaming !== null ? (
          <form onSubmit={saveTitle} className="flex min-w-0 flex-1 items-center gap-2">
            <label htmlFor="conv-title" className="sr-only">
              Conversation title
            </label>
            <input
              id="conv-title"
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
              className={cx(
                "min-w-0 flex-1 rounded-md border border-control bg-white px-2 py-1 text-sm dark:bg-slate-900",
                focusRing,
              )}
            />
            <Button size="sm" type="submit" variant="primary">
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>
              Cancel
            </Button>
          </form>
        ) : (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-2.5 md:max-lg:order-first md:max-lg:basis-[calc(100%-6rem)]">
              {member && (
                <span className="hidden md:contents">
                  <Avatar name={crewName(member.name)} />
                </span>
              )}
              <div className="hidden min-w-0 md:block">
                <div className="flex min-w-0 items-center gap-2">
                  <h1 className="min-w-0 truncate font-semibold">{title}</h1>
                  <span className="flex min-w-0 items-center gap-1.5 overflow-hidden [&>*]:min-w-0">
                    {tags}
                  </span>
                </div>
                {subtitle && (
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
                )}
              </div>
              {/* Phones: the title is up in the top bar, so this row only has the tags. */}
              <span className="flex min-w-0 items-center gap-1.5 overflow-hidden md:hidden [&>*]:min-w-0">
                {tags}
              </span>
              {member && (
                <a
                  href={href(`/crew/${member.slug}`)}
                  title={`${crewName(member.name)}'s settings`}
                  aria-label={`${crewName(member.name)}'s settings`}
                  className={cx(
                    "hidden shrink-0 rounded p-1 text-slate-400 transition-colors md:block hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200",
                    focusRing,
                  )}
                >
                  <GearGlyph />
                </a>
              )}
            </div>
            <ContextMeter
              className="md:max-lg:ml-auto"
              context={chatContext.context}
              speed={chatContext.speed}
              {...(conversation?.surface === "web" && !state.busy
                ? { onStartFresh: () => void startFresh() }
                : {})}
            />
            {voice && voice.stt !== "off" && !readOnly && (
              <Button
                size="sm"
                variant={handsFree ? "primary" : "ghost"}
                aria-pressed={handsFree}
                className="shrink-0 md:max-lg:order-first"
                title="Read replies aloud and send what you say right away"
                onClick={() => setHandsFree(!handsFree)}
              >
                Hands-free
              </Button>
            )}
            {people && conversation && (
              <PeopleDialog
                conversationId={conversationId}
                mine={conversation.mine}
                onClose={() => setPeople(false)}
                onChanged={onPinned}
                onLeft={onDeleted}
              />
            )}
            {conversation?.surface === "web" && !conversation.mine && (
              <Button
                size="sm"
                variant="ghost"
                className="shrink-0"
                onClick={() => setPeople(true)}
              >
                <NavIcon name="users" size={16} />
                People
              </Button>
            )}
            {conversation?.surface === "web" && conversation.mine && (
              <>
                {/* Icons only until there is room for words, so the title keeps its space. */}
                <Button
                  size="sm"
                  variant="ghost"
                  className={headerAction}
                  disabled={state.busy || resetting}
                  title={t(
                    "Start fresh: the crew members forget this chat so far, and the messages stay here. You can also type /new.",
                  )}
                  onClick={() => void startFresh()}
                >
                  <FreshGlyph />
                  <span className="sr-only 2xl:not-sr-only">Start fresh</span>
                </Button>
                {sharing && (
                  <ShareDialog
                    conversationId={conversationId}
                    onClose={() => setSharing(false)}
                    onChanged={onPinned}
                  />
                )}
                {/* Pin, rename and delete: in a menu until the header is wide enough for all. */}
                <span className="2xl:hidden">
                  <MoreMenu
                    items={[
                      ...(hasTasks
                        ? [
                            {
                              label: "Tasks",
                              icon: "lists" as const,
                              onSelect: () => setShowTasks(true),
                            },
                          ]
                        : []),
                      {
                        label: conversation.pinned ? "Unpin" : "Pin",
                        icon: "pin",
                        onSelect: () => void togglePin(),
                      },
                      {
                        label: "Rename",
                        icon: "pencil",
                        onSelect: () => setRenaming(conversation.title ?? ""),
                      },
                      ...(conversation.private || conversation.projectId
                        ? []
                        : [
                            {
                              label: conversation.group ? "People" : "Add people",
                              icon: "users" as const,
                              onSelect: () => setPeople(true),
                            },
                          ]),
                      ...(conversation.private
                        ? []
                        : [
                            {
                              label: conversation.shared ? "Shared link" : "Share link",
                              icon: "share" as const,
                              onSelect: () => setSharing(true),
                            },
                          ]),
                      {
                        label: "Save as file",
                        icon: "download",
                        onSelect: () => void saveAsFile(),
                      },
                      {
                        label: conversation.archived ? "Unarchive" : "Archive",
                        icon: "backup",
                        onSelect: () => void toggleArchive(),
                      },
                      {
                        label: "Delete",
                        icon: "trash",
                        danger: true,
                        onSelect: () => void remove(),
                      },
                    ]}
                  />
                </span>
                <span className="hidden items-center gap-2 2xl:flex">
                  {hasTasks && (
                    <Button size="sm" variant="ghost" onClick={() => setShowTasks(true)}>
                      <NavIcon name="lists" size={16} />
                      Tasks
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-pressed={conversation.pinned}
                    onClick={() => void togglePin()}
                  >
                    <NavIcon name="pin" size={16} />
                    {conversation.pinned ? "Unpin" : "Pin"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setRenaming(conversation.title ?? "")}
                  >
                    <NavIcon name="pencil" size={16} />
                    Rename
                  </Button>
                  {!conversation.private && !conversation.projectId && (
                    <Button size="sm" variant="ghost" onClick={() => setPeople(true)}>
                      <NavIcon name="users" size={16} />
                      People
                    </Button>
                  )}
                  {!conversation.private && (
                    <Button size="sm" variant="ghost" onClick={() => setSharing(true)}>
                      <NavIcon name="share" size={16} />
                      Share
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => void saveAsFile()}>
                    <NavIcon name="download" size={16} />
                    Save
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void toggleArchive()}>
                    <NavIcon name="backup" size={16} />
                    {conversation.archived ? "Unarchive" : "Archive"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void remove()}>
                    <NavIcon name="trash" size={16} />
                    Delete
                  </Button>
                </span>
              </>
            )}
          </>
        )}
      </div>
      {conversation?.private && (
        <div className="flex items-center gap-2 border-b border-accent-200 bg-accent-50 px-3 py-2 text-sm text-accent-900 dark:border-accent-900 dark:bg-accent-950/50 dark:text-accent-100">
          <LockGlyph />
          <p className="min-w-0 flex-1">
            Private chat. It is deleted when you end it, or after an hour without use.
          </p>
          <Button size="sm" onClick={() => void remove()}>
            End chat
          </Button>
        </div>
      )}
      {task && <TaskBanner task={task} />}
      {!task && (
        <TasksSheet
          conversationId={conversationId}
          open={showTasks}
          onClose={() => setShowTasks(false)}
        />
      )}
      <TopBarTitle>
        <h1 className="truncate text-[15px] font-semibold leading-tight">{title}</h1>
        {subtitle && (
          <p className="truncate text-xs leading-tight text-slate-500 dark:text-slate-400">
            {subtitle}
          </p>
        )}
      </TopBarTitle>

      <div
        ref={scroller}
        onScroll={onScroll}
        className={cx(
          "relative min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6",
          // Room for the pets sitting on the message box, so they never cover the last message.
          pets.length > 0 && "pb-16",
        )}
        aria-live="polite"
        aria-busy={state.busy}
      >
        <div className="mx-auto max-w-3xl">
          {loadError && <ErrorText>{loadError}</ErrorText>}
          {/* "No messages yet" only once that is known, not while an older chat loads. */}
          {more === null && state.items.length === 0 && !loadError && (
            <div className="mx-auto max-w-md pt-6">
              <Loading />
            </div>
          )}
          {more !== null &&
            state.items.length === 0 &&
            restoredApprovals.length === 0 &&
            !loadError && (
              <EmptyState
                className="mt-6 border-none bg-transparent dark:bg-transparent"
                icon={
                  member && direct ? (
                    <Avatar name={crewName(member.name)} size="lg" />
                  ) : (
                    <NavIcon name="bridge" size={22} />
                  )
                }
                title={
                  member && direct
                    ? `This is your chat with ${crewName(member.name)}`
                    : "No messages yet"
                }
              >
                {member && direct
                  ? `${t(member.role)}. Ask a question, think something through, or hand over a job.`
                  : `Say hello. Ask for anything, and the right ${words.crewMember} picks it up.`}
              </EmptyState>
            )}
          {more !== null &&
            state.items.length === 0 &&
            !readOnly &&
            !direct &&
            !loadError &&
            !text && (
              <div className="mx-auto mt-3 flex max-w-md flex-wrap justify-center gap-2">
                {chatStarters(savedPrompts.data ?? []).map((s) => (
                  <Button
                    key={s.label}
                    className="min-h-11 rounded-full"
                    onClick={() => {
                      setText(s.text);
                      inputRef.current?.focus();
                    }}
                  >
                    {s.label}
                  </Button>
                ))}
              </div>
            )}
          {(more || earlierLoaded > 0) && state.items.length > 0 && (
            <div className="mb-4 flex justify-center">
              <Button size="sm" disabled={loadingEarlier} onClick={() => void showEarlier()}>
                {loadingEarlier ? "Loading…" : "Show earlier messages"}
              </Button>
            </div>
          )}
          <TimelineView
            items={earlierLoaded > 0 ? state.items.slice(earlierLoaded) : state.items}
            selfId={user.id}
            onRetry={canResend ? (again) => send(undefined, again) : undefined}
            onContinue={canResend ? () => send(undefined, "Continue") : undefined}
            onEdit={
              canResend
                ? (old) => {
                    setText(old);
                    inputRef.current?.focus();
                  }
                : undefined
            }
          />
          {restoredApprovals.length > 0 && (
            <div className="mt-4 space-y-4">
              {restoredApprovals.map((a) => (
                <ApprovalCard key={a.id} approval={a} />
              ))}
            </div>
          )}
        </div>
      </div>

      {readOnly ? (
        <p className="border-t border-slate-200 bg-white px-3 pt-3 pb-[calc(0.75rem+var(--safe-bottom))] text-center text-sm text-slate-500 sm:px-6 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          {conversation?.surface === "api"
            ? "Another app started this chat with one of your keys. It carries on from there."
            : `This conversation happened in ${surfaceLabel(conversation?.surface ?? "") ?? "another app"}. Reply there to continue it.`}
        </p>
      ) : (
        <form
          onSubmit={send}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("Files")) e.preventDefault();
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            files.add(e.dataTransfer.files);
          }}
          className="border-t border-slate-200 bg-white px-3 pt-3 pb-[calc(0.75rem+var(--safe-bottom))] sm:px-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="relative mx-auto max-w-3xl space-y-2">
            <PetDock
              pets={pets}
              className={cx(
                "absolute bottom-[calc(100%+0.5rem)] left-1 transition-opacity duration-300",
                readingBack && "opacity-25 [&>*]:pointer-events-none!",
              )}
            />
            {state.error && (
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <ChatError message={state.error} detail={state.errorDetail} />
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => dispatch({ type: "dismissError" })}
                >
                  Dismiss
                </Button>
              </div>
            )}
            <ErrorText>{sendError}</ErrorText>
            {!task && (
              <TasksStrip conversationId={conversationId} onOpen={() => setShowTasks(true)} />
            )}
            <QueuedMessages
              items={queued}
              steering={steering}
              onSteer={steerId ? steer : undefined}
              onEdit={editQueued}
              onRemove={(item) => {
                setQueued((was) => was.filter((q) => q.id !== item.id));
                discardPending(item.files);
              }}
            />
            {state.busy && (text.trim() !== "" || files.ids.length > 0) && (
              <div className="flex items-center justify-end gap-2">
                <Button
                  size="sm"
                  onClick={sendNext}
                  disabled={steering || files.uploading}
                  title="Send after this reply"
                >
                  Queue
                </Button>
                {steerId && canSteer(text, files.items) && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => void steer()}
                    disabled={steering}
                    title="Update the current reply at its next step"
                  >
                    Steer
                  </Button>
                )}
              </div>
            )}
            <PendingFiles items={files.items} onRemove={files.remove} />
            {query !== null && !slashClosed && <SlashMenu items={slash} active={slashActive} />}
            <div className="flex items-end gap-2">
              <AttachButtons onFiles={files.add} disabled={files.full} />
              {voice && voice.stt !== "off" && (
                <MicButton
                  mode={voice.stt}
                  disabled={state.busy && handsFree}
                  onError={setSendError}
                  onText={(heard) => {
                    // Hands-free sends right away, unless it cannot yet (a file still uploading,
                    // the crew still answering): then the words wait in the composer, not lost.
                    if (handsFree && !state.busy && !files.uploading) {
                      send(undefined, heard);
                      return;
                    }
                    setText((t) => (t.trim() ? `${t.trimEnd()} ${heard}` : heard));
                    inputRef.current?.focus();
                  }}
                />
              )}
              <label htmlFor="composer" className="sr-only">
                Message
              </label>
              <textarea
                id="composer"
                ref={inputRef}
                rows={rows}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={onKeyDown}
                enterKeyHint={enterAddsLine() ? "enter" : "send"}
                onPaste={(e) => {
                  if (!e.clipboardData.files.length) return;
                  e.preventDefault();
                  files.add(e.clipboardData.files);
                }}
                placeholder={
                  state.busy
                    ? steerId
                      ? "Queue or steer…"
                      : "Queue a message"
                    : direct && member
                      ? `Message ${crewName(member.name)}`
                      : `Message the ${words.crew.toLowerCase()}`
                }
                className={cx(
                  "min-h-[42px] flex-1 resize-none rounded-xl border border-control bg-white px-3.5 py-2 text-[15px] shadow-xs transition-[border-color,box-shadow] duration-150 dark:bg-slate-950",
                  focusRing,
                )}
              />
              {state.busy ? (
                <Button
                  variant="danger"
                  onClick={() => socket.send({ type: "abort", conversationId })}
                >
                  Stop
                </Button>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  aria-label="Send"
                  className="h-[42px] max-sm:w-[42px] max-sm:px-0"
                  disabled={
                    steering ||
                    (!text.trim() && !files.ids.length) ||
                    files.uploading ||
                    socketState !== "open"
                  }
                >
                  <span className="hidden sm:inline">Send</span>
                  <span className="sm:hidden">
                    <SendGlyph />
                  </span>
                </Button>
              )}
            </div>
            <p
              className={cx(
                "text-xs text-slate-500 dark:text-slate-400",
                // Keyboard tips mean nothing on a phone; the hands-free tip still does.
                !handsFree && "hidden sm:block",
              )}
            >
              {handsFree
                ? "Hands-free: tap the mic, speak, tap again to send. Replies are read aloud."
                : state.busy
                  ? steerId && canSteer(text, files.items)
                    ? "Enter queues for later. Steer updates this reply at the next step."
                    : "Enter queues your message for after this reply."
                  : "Enter to send, Shift+Enter for a new line, / for saved prompts."}
            </p>
          </div>
        </form>
      )}
    </>
  );
}

/** A message typed while a reply was coming, with the files picked for it. */
interface QueuedMessage {
  id: number;
  text: string;
  files: PendingFile[];
}

function canSteer(text: string, files: PendingFile[]) {
  return !files.length && !!text.trim() && !text.trimStart().startsWith("/");
}

/** Messages waiting to send, in order. A writer can also steer with a queued message. */
function QueuedMessages({
  items,
  steering,
  onSteer,
  onEdit,
  onRemove,
}: {
  items: QueuedMessage[];
  steering: boolean;
  onSteer: ((item: QueuedMessage) => void) | undefined;
  onEdit: (item: QueuedMessage) => void;
  onRemove: (item: QueuedMessage) => void;
}) {
  if (!items.length) return null;
  return (
    <section
      aria-label="Waiting to send"
      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800/60"
    >
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {items.length === 1
          ? "Sends when this reply is done"
          : `${items.length} messages send one at a time, in this order`}
      </p>
      <ol className="mt-1 max-h-44 divide-y overflow-y-auto overscroll-contain divide-slate-200 dark:divide-slate-700">
        {items.map((item, i) => (
          <li key={item.id} className="flex items-center gap-2 py-1.5">
            {items.length > 1 && (
              <span
                aria-hidden="true"
                className="flex size-5 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[11px] font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300"
              >
                {i + 1}
              </span>
            )}
            <div className="min-w-0 flex-1">
              {item.text && (
                <p className="line-clamp-2 break-words whitespace-pre-wrap">{item.text}</p>
              )}
              {item.files.length > 0 && (
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {item.files.length === 1
                    ? `With ${item.files[0]?.name}`
                    : `With ${item.files.length} files`}
                </p>
              )}
            </div>
            {onSteer && canSteer(item.text, item.files) && (
              <Button
                size="sm"
                disabled={steering}
                onClick={() => onSteer(item)}
                title="Use this message in the current reply"
              >
                Steer
              </Button>
            )}
            <Button size="sm" variant="ghost" disabled={steering} onClick={() => onEdit(item)}>
              Edit
            </Button>
            <button
              type="button"
              aria-label={`Remove: ${(item.text || item.files[0]?.name || "").slice(0, 40)}`}
              disabled={steering}
              onClick={() => onRemove(item)}
              className={cx(
                "flex size-9 shrink-0 items-center justify-center rounded-lg text-lg leading-none text-slate-500 hover:bg-black/10 dark:text-slate-400 dark:hover:bg-white/10",
                focusRing,
              )}
            >
              <span aria-hidden="true">×</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Messages loaded at a time; older ones come with "Show earlier messages". */
const PAGE_SIZE = 100;
/** How many of those are drawn when a chat opens; drawing them all makes a phone wait. */
const FIRST_SHOWN = 30;

function ListLabel({ children }: { children: ReactNode }) {
  return (
    <p className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
      {children}
    </p>
  );
}

/** Who a conversation is with: its crew member, or the Captain for a bridge chat. */
function withWhom(
  c: ConversationDto,
  crew: CrewDto[],
  captainName: string,
  crewName: (name: string) => string,
  t: (text: string) => string,
): string {
  if (c.kind !== "direct") return captainName;
  const member = crew.find((m) => m.slug === c.crewSlug);
  return member ? crewName(member.name) : (c.crewSlug ?? t("Crew member"));
}

type MenuItem = {
  label: string;
  icon: "pin" | "pencil" | "trash" | "download" | "backup" | "lists" | "share" | "users";
  danger?: boolean;
  onSelect: () => void;
};

/** A "more" button that opens a short list of actions below it. */
function MoreMenu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      // Back to the button, so the keyboard does not lose its place.
      box.current?.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    box.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <Button
        size="sm"
        variant="ghost"
        className={headerAction}
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <DotsGlyph />
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute top-full right-0 z-30 mt-1 w-40 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg animate-page-in dark:border-slate-700 dark:bg-slate-900"
        >
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                it.onSelect();
              }}
              className={cx(
                "flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800",
                focusRing,
                it.danger ? "text-red-700 dark:text-red-300" : "text-slate-700 dark:text-slate-200",
              )}
            >
              <NavIcon name={it.icon} size={16} />
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function DotsGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </svg>
  );
}

function SendGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M10 16V4M4.5 9.5 10 4l5.5 5.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FreshGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}

function GearGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function PinGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-label="Pinned"
      role="img"
      className="shrink-0 text-accent-700 dark:text-accent-300"
    >
      <path d="M15 3l6 6-3 1-3.5 3.5L15 18l-2 2-4-4-5 5-1-1 5-5-4-4 2-2 4.5.5L13 6z" />
    </svg>
  );
}

interface ConversationSearch {
  query: string;
  setQuery: (q: string) => void;
  /** Showing results instead of the conversation list. */
  active: boolean;
  results: ConversationSearchResultDto[] | null;
  loading: boolean;
  error: string | null;
}

/** Search as you type (debounced); two characters or more. */
function useConversationSearch(): ConversationSearch {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ConversationSearchResultDto[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = query.trim();
  const active = q.length >= 2;

  useEffect(() => {
    if (!active) {
      setResults(null);
      setError(null);
      return;
    }
    let stale = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .searchConversations(q)
        .then((r) => {
          if (!stale) {
            setResults(r.results);
            setError(null);
          }
        })
        .catch((err) => {
          if (!stale) setError(errorMessage(err));
        })
        .finally(() => {
          if (!stale) setLoading(false);
        });
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [q, active]);

  return { query, setQuery, active, results, loading, error };
}

function SearchResults({
  search,
  conversationId,
  crewList,
  projectNames,
}: {
  search: ConversationSearch;
  conversationId: string | null;
  crewList: CrewDto[];
  projectNames: Map<string, string>;
}) {
  const crewName = useCrewName();
  const t = useThemeText();
  return (
    <div
      className="relative min-h-0 flex-1 overflow-y-auto p-2 md:pb-[calc(0.5rem+var(--safe-bottom))]"
      aria-live="polite"
    >
      <div className="flex items-center justify-between px-3 py-1 text-xs text-slate-500 dark:text-slate-400">
        <span>
          {search.loading && !search.results
            ? "Searching…"
            : `${search.results?.length ?? 0} conversation${search.results?.length === 1 ? "" : "s"}`}
        </span>
        <button
          type="button"
          onClick={() => search.setQuery("")}
          className={cx("rounded px-1 hover:text-slate-800 dark:hover:text-slate-100", focusRing)}
        >
          Clear
        </button>
      </div>
      <ErrorText>{search.error}</ErrorText>
      {search.results?.length === 0 && (
        <p className="p-3 text-sm text-slate-500 dark:text-slate-400">
          No matches. Try other words, or "an exact phrase".
        </p>
      )}
      <ul className="space-y-0.5">
        {search.results?.map((r) => (
          <li key={r.conversation.id}>
            <a
              href={href(`/bridge/${r.conversation.id}`)}
              aria-current={r.conversation.id === conversationId ? "page" : undefined}
              className={cx(
                "block rounded-md px-3 py-2",
                focusRing,
                r.conversation.id === conversationId
                  ? "bg-accent-700/10 dark:bg-accent-400/10"
                  : "hover:bg-slate-100 active:bg-slate-200/70 dark:hover:bg-slate-800 dark:active:bg-slate-700/70",
              )}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1 text-sm font-medium">
                  {r.conversation.pinned && <PinGlyph />}
                  <span className="truncate">
                    {conversationTitle(r.conversation, crewList, crewName, t)}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">
                  {formatTime(r.conversation.updatedAt)}
                </span>
              </span>
              <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <ConversationTags c={r.conversation} projectNames={projectNames} />
              </span>
              {r.matches.map((m) => (
                <span
                  key={m.messageId}
                  className="mt-1 line-clamp-3 block text-xs text-slate-600 dark:text-slate-300"
                >
                  <span className="font-medium">{crewName(m.author)}: </span>
                  <Snippet text={m.snippet} />
                </span>
              ))}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A search snippet with matched words highlighted; plain text only, never HTML. */
function Snippet({ text }: { text: string }) {
  let offset = 0;
  return (
    <>
      {splitHighlights(text).map((part) => {
        const key = offset;
        offset += part.text.length;
        return part.mark ? (
          <mark
            key={key}
            className="rounded bg-amber-200/70 px-0.5 text-inherit dark:bg-amber-500/30"
          >
            {part.text}
          </mark>
        ) : (
          <span key={key}>{part.text}</span>
        );
      })}
    </>
  );
}

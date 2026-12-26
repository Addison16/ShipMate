import type { AttachmentDto, MessageDto, OpenRouterReplyDto } from "@shipmate/core";
import { type MouseEvent, memo, type ReactNode, useEffect, useState } from "react";
import { useCrewName, useThemeText } from "../appearance.js";
import { useUser } from "../auth.js";
import { publishedApp, publishedApps } from "../lib/chat-apps.js";
import { messageAttachments } from "../lib/files.js";
import { formatTime } from "../lib/format.js";
import { petPreview } from "../lib/pets.js";
import { replyActivity, routeLabel, savedRoute } from "../lib/reply-activity.js";
import { taskMessage } from "../lib/tasks.js";
import {
  type Handoff,
  messageHandoff,
  metaTools,
  type TimelineItem,
  type ToolChip,
} from "../lib/timeline.js";
import { ApprovalCard } from "./ApprovalCard.js";
import { MessageFiles } from "./Attachments.js";
import { Avatar } from "./Avatar.js";
import { ChatError } from "./ChatError.js";
import { CopyButton } from "./CopyButton.js";
import { AppCard, Markdown } from "./Markdown.js";
import { PetPreviewCard } from "./Pet.js";
import { TaskBrief, TaskCard, TaskEnded, TaskResult, TaskSentBack } from "./Tasks.js";
import { ThemeChatCard } from "./ThemeCard.js";
import { ToolCalls } from "./ToolCalls.js";
import { cx, focusRing } from "./ui.js";
import { ListenButton } from "./Voice.js";

/** Three dots that bob in turn while a crew member is working on a reply. */
export function TypingDots({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1", className)} aria-hidden="true">
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          className="size-1.5 animate-typing rounded-full bg-current motion-reduce:animate-none"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}

function Elapsed({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  if (elapsed < 2) return null;
  return (
    <span
      aria-hidden="true"
      className="shrink-0 text-xs text-slate-500 tabular-nums dark:text-slate-400"
    >
      {elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`}
    </span>
  );
}

function ReplyActivity({ item }: { item: Extract<TimelineItem, { kind: "stream" }> }) {
  const { progress, text, tools, startedAt } = item;
  const hideTools = useUser().preferences.toolCallDisplay === "hidden";
  const lookups = [
    progress?.memory && progress.phase !== "memory" && "Memory checked",
    progress?.documents && progress.phase !== "documents" && "Documents searched",
  ].filter(Boolean);
  return (
    <div
      className={cx("text-sm", text && "mt-2 border-t border-slate-200 pt-2 dark:border-slate-700")}
    >
      <div className="flex min-h-6 items-center gap-2 text-accent-700 dark:text-accent-300">
        <TypingDots className="shrink-0" />
        <span role="status" aria-atomic="true" className="min-w-0 break-words">
          {hideTools && (tools.some((tool) => tool.running) || progress?.phase === "preparing_tool")
            ? "Working"
            : replyActivity(tools, progress, text)}
        </span>
        {startedAt !== undefined && <Elapsed startedAt={startedAt} />}
      </div>
      {!hideTools && lookups.length > 0 && (
        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{lookups.join(" · ")}</div>
      )}
    </div>
  );
}

export function HandoffLine({ handoff }: { handoff: Handoff }) {
  const crewName = useCrewName();
  return (
    <div className="my-1 flex animate-fade-in items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
      <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
      <span className="max-w-[80%] text-center">
        <span className="font-medium text-accent-800 dark:text-accent-300">
          {crewName(handoff.from.name)} → {crewName(handoff.to.name)}
        </span>
        {handoff.task && <span>: {handoff.task}</span>}
      </span>
      <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
    </div>
  );
}

function Bubble({
  name,
  mine,
  time,
  tools,
  children,
  live,
  route,
  files = [],
  actions,
  newest = false,
}: {
  name: string;
  mine: boolean;
  time?: string;
  tools: ToolChip[];
  children: ReactNode;
  live?: boolean;
  route?: OpenRouterReplyDto | undefined;
  /** Photos and files sent with the message, shown above its text. */
  files?: AttachmentDto[];
  /** Small buttons next to the name (e.g. read aloud). */
  actions?: ReactNode;
  /** The newest message on each side keeps its buttons in view. */
  newest?: boolean;
}) {
  const [shown, setShown] = useState(false);
  const display = useUser().preferences.toolCallDisplay;
  // A tap on an older message shows its buttons; taps on links and buttons do their own thing.
  const onTap = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest("a,button,summary,input,pre,img")) return;
    if (!window.getSelection()?.isCollapsed) return;
    setShown((was) => !was);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only reveals buttons that a keyboard or screen reader reaches anyway
    // biome-ignore lint/a11y/useKeyWithClickEvents: focusing the buttons shows them
    <div
      onClick={actions && !newest ? onTap : undefined}
      className={cx(
        "group/msg flex flex-col",
        mine ? "animate-msg-in-mine items-end" : "animate-msg-in items-start",
      )}
    >
      <div className="mb-1 flex max-w-full flex-wrap items-center gap-2 px-1 text-xs text-slate-500 dark:text-slate-400">
        {!mine && <Avatar name={name} size="sm" />}
        <span className="font-medium text-slate-700 dark:text-slate-200">{name}</span>
        {time && <time>{time}</time>}
        {actions && (
          <span
            className={cx(
              "inline-flex items-center gap-1 transition-opacity duration-150",
              mine && "order-first",
              !newest &&
                !shown &&
                "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100",
            )}
          >
            {actions}
          </span>
        )}
      </div>
      {route && (
        <div className="mb-1.5 max-w-[85%] px-1 text-xs [overflow-wrap:anywhere] text-slate-500 dark:text-slate-400">
          <span className="font-medium text-slate-700 dark:text-slate-200">OpenRouter</span>
          {" · "}
          {routeLabel(route, !!live)}
        </div>
      )}
      <ToolCalls tools={tools} display={display} />
      {files.length > 0 && (
        <div className="mb-1.5 max-w-[85%]">
          <MessageFiles files={files} mine={mine} />
        </div>
      )}
      {children !== null && (
        <div
          className={cx(
            "max-w-[85%] rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed",
            mine
              ? "rounded-tr-sm bg-gradient-to-br from-accent-600 to-accent-700 text-white shadow-sm dark:from-accent-600 dark:to-accent-700 [&_a]:text-white [&_code]:bg-accent-900/50"
              : "rounded-tl-sm border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** The small buttons beside a message's name. */
const ACTION =
  "text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200";

function ActionButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "inline-flex min-h-7 items-center rounded px-1.5 py-0.5 text-xs",
        ACTION,
        focusRing,
      )}
    >
      {children}
    </button>
  );
}

/**
 * One message. Memoized: a keystroke or a piece of a streaming reply redraws the chat, and only
 * the messages that changed should be formatted again.
 */
const MessageView = memo(function MessageView({
  item,
  selfId,
  extra,
  newest,
  onRetry,
  onContinue,
}: {
  item: Extract<TimelineItem, { kind: "message" | "stream" }>;
  selfId: string;
  /** Buttons only the newest messages get (Try again, Edit). */
  extra?: ReactNode;
  /** The latest message from this side of the chat. */
  newest?: boolean;
  /** Set on a "stopped before finishing" note that can be tried again. */
  onRetry?: (() => void) | undefined;
  /** Set on the newest "hit its length limit" note: asks for the rest of the reply. */
  onContinue?: (() => void) | undefined;
}) {
  const crewName = useCrewName();
  const t = useThemeText();
  if (item.kind === "stream") {
    return (
      <Bubble
        key="reply"
        name={crewName(item.crew.name)}
        mine={false}
        tools={item.tools}
        route={item.progress?.openRouter}
        live={!item.done}
      >
        {item.text && <Markdown text={item.text} />}
        {!item.done && <ReplyActivity item={item} />}
      </Bubble>
    );
  }
  const { message } = item;
  const a = message.author;
  if (message.meta?.sessionReset) {
    return (
      <div className="flex items-center gap-3 py-1 text-xs text-slate-500 dark:text-slate-400">
        <span className="h-px min-w-6 flex-1 bg-slate-200 dark:bg-slate-800" />
        <span className="max-w-[75%] text-center">
          {resetNote(message.content, crewName, t)} · {formatTime(message.createdAt)}
        </span>
        <span className="h-px min-w-6 flex-1 bg-slate-200 dark:bg-slate-800" />
      </div>
    );
  }
  const preview = petPreview(message);
  if (preview) return <PetPreviewCard preview={preview} />;
  const question = answeredQuestion(message);
  if (question) return <AnsweredQuestion {...question} />;
  const theme = message.meta?.theme as { id?: unknown } | undefined;
  if (typeof theme?.id === "string") return <ThemeChatCard id={theme.id} />;
  // A job handed over in the background: its card, and the news about it.
  const about = taskMessage(message);
  if (about?.kind === "started") return <TaskCard info={about} />;
  if (about?.kind === "sentBack") return <TaskSentBack info={about} />;
  if (about?.kind === "ended") return <TaskEnded info={about} />;
  if (about?.kind === "brief") return <TaskBrief info={about} />;
  if (message.meta?.turnError === true) {
    // Why a reply never came (it failed, or Shipmate restarted), kept for whoever comes back.
    const detail = message.meta.detail;
    return (
      <div className="mx-auto w-full max-w-[85%]">
        <ChatError
          message={`${t(message.content)} · ${formatTime(message.createdAt)}`}
          detail={typeof detail === "string" ? detail : null}
        />
        {onRetry && (
          <div className="mt-1 flex justify-end">
            <ActionButton onClick={onRetry}>Try again</ActionButton>
          </div>
        )}
      </div>
    );
  }
  if (message.meta?.cutOff === true) {
    // The reply above stopped at the most the model may write at once, not because it was done.
    const detail = message.meta.detail;
    return (
      <div className="mx-auto w-full max-w-[85%]">
        <ChatError
          tone="note"
          plain
          message={t(message.content)}
          detail={typeof detail === "string" ? detail : null}
        />
        {onContinue && (
          <div className="mt-1 flex justify-end">
            <ActionButton onClick={onContinue}>Continue</ActionButton>
          </div>
        )}
      </div>
    );
  }
  if (message.meta?.resumed === true) {
    // Shipmate restarted mid-reply and the crew member is answering again below.
    const detail = message.meta.detail;
    return (
      <div className="mx-auto w-full max-w-[85%]">
        <ChatError
          tone="note"
          message={`${t(message.content)} · ${formatTime(message.createdAt)}`}
          detail={typeof detail === "string" ? detail : null}
        />
      </div>
    );
  }
  if (a.kind === "system" || message.role === "system") {
    return (
      <div className="mx-auto max-w-[85%] text-center text-xs text-slate-500 dark:text-slate-400">
        <Markdown text={t(message.content)} />
      </div>
    );
  }
  const handoff = messageHandoff(message);
  const mine = a.kind === "user" && a.id === selfId;
  const files = messageAttachments(message);
  const apps = a.kind === "crew" ? publishedApps(message.meta).map(publishedApp) : [];
  return (
    <>
      {handoff && <HandoffLine handoff={handoff} />}
      <Bubble
        key="reply"
        name={a.kind === "user" ? (mine ? "You" : a.name) : crewName(a.name)}
        mine={mine}
        time={
          a.kind === "user" && typeof message.meta?.steerStreamId === "string"
            ? `Steered · ${formatTime(message.createdAt)}`
            : formatTime(message.createdAt)
        }
        tools={item.liveTools ?? metaTools(message)}
        route={a.kind === "crew" ? savedRoute(message.meta?.openRouter) : undefined}
        actions={
          message.content ? (
            <>
              {a.kind === "crew" && <ListenButton id={message.id} text={message.content} />}
              <CopyButton text={message.content} label="Copy message" className={ACTION} />
              {extra}
            </>
          ) : (
            extra
          )
        }
        files={files}
        newest={!!newest}
      >
        {about?.kind === "result" ? (
          <TaskResult task={about.task} text={message.content} />
        ) : message.content || (!files.length && !apps.length) ? (
          <Markdown text={message.content} />
        ) : null}
        {apps.length > 0 && (
          <div className="mt-2 space-y-2">
            {apps.map((app) => (
              <AppCard key={app.source?.id} app={app} messageId={message.id} />
            ))}
          </div>
        )}
      </Bubble>
    </>
  );
});

/** "Fresh start. Captain won't remember…" with the name as this person sees it. */
function resetNote(content: string, crewName: (name: string) => string, t: (s: string) => string) {
  const m = /^Fresh start\. (.+) won't remember the messages above\.$/.exec(content);
  if (!m?.[1]) return t(content);
  const who = m[1] === "The crew" ? t("The Crew") : crewName(m[1]);
  return `Fresh start. ${who} won't remember the messages above.`;
}

interface Answered {
  crew: string;
  text: string;
  answer: string | null;
}

function answeredQuestion(m: MessageDto): Answered | null {
  const q = m.meta?.question as
    | { crew?: { name?: unknown }; text?: unknown; answer?: unknown }
    | undefined;
  if (!q || typeof q.text !== "string") return null;
  return {
    crew: typeof q.crew?.name === "string" ? q.crew.name : "The crew",
    text: q.text,
    answer: typeof q.answer === "string" ? q.answer : null,
  };
}

/** A crew member's question and the person's answer, kept in the conversation. */
function AnsweredQuestion({ crew, text, answer }: Answered) {
  const crewName = useCrewName();
  return (
    <div className="mx-auto w-full max-w-md rounded-xl border border-slate-200 bg-white/60 px-3.5 py-2.5 text-sm dark:border-slate-800 dark:bg-slate-900/60">
      <p className="text-xs text-slate-600 dark:text-slate-300">{crewName(crew)} asked</p>
      <p className="mt-0.5 break-words text-slate-800 dark:text-slate-100">{text}</p>
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 text-xs text-slate-600 dark:text-slate-300">
        You:
        {answer === null ? (
          <span className="italic">skipped</span>
        ) : (
          <span className="min-w-0 rounded-md bg-accent-100 px-2 py-0.5 text-sm font-medium whitespace-pre-wrap break-words text-accent-900 dark:bg-accent-500/20 dark:text-accent-100">
            {answer}
          </span>
        )}
      </p>
    </div>
  );
}

/** The last message you sent, when it can be sent again as it was: text only, no files. */
export function lastOwnMessage(items: TimelineItem[], selfId: string): MessageDto | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind !== "message") continue;
    const m = it.message;
    if (m.author.kind !== "user" || m.author.id !== selfId) continue;
    return m.content.trim() && !messageAttachments(m).length ? m : null;
  }
  return null;
}

export function TimelineView({
  items,
  selfId,
  onRetry,
  onEdit,
  onContinue,
}: {
  items: TimelineItem[];
  selfId: string;
  /** Ask for the rest of a reply that hit its length limit. Left out while a reply is being written. */
  onContinue?: (() => void) | undefined;
  /** Send your last message again. Left out while a reply is being written. */
  onRetry?: ((text: string) => void) | undefined;
  /** Put your last message back in the message box to change it. */
  onEdit?: ((text: string) => void) | undefined;
}) {
  const own = lastOwnMessage(items, selfId);
  const last = items[items.length - 1];
  const lastReply = items.findLast(
    (it) => it.kind === "message" && it.message.author.kind === "crew",
  );
  const lastMine = items.findLast(
    (it) =>
      it.kind === "message" && it.message.author.kind === "user" && it.message.author.id === selfId,
  );
  // Try again sits on the newest thing in the chat, when that is a reply (or a note that the
  // reply failed) to your last message.
  const ownAt = own
    ? items.findIndex((it) => it.kind === "message" && it.message.id === own.id)
    : -1;
  // Once jobs were handed over for it, sending the message again would start them all twice.
  const handedOver = items
    .slice(ownAt + 1)
    .some((it) => it.kind === "message" && taskMessage(it.message) !== null);
  const retryKey =
    own && onRetry && !handedOver && last?.kind === "message" && last.message.id !== own.id
      ? last.key
      : null;
  return (
    <div className="space-y-4">
      {items.map((it) => {
        if (it.kind === "message") {
          const retry =
            it.key === retryKey && own && onRetry ? () => onRetry(own.content) : undefined;
          const failed = it.message.meta?.turnError === true;
          const edit =
            own && onEdit && it.message.id === own.id ? (
              <ActionButton onClick={() => onEdit(own.content)}>Edit</ActionButton>
            ) : null;
          return (
            <MessageView
              key={it.key}
              item={it}
              selfId={selfId}
              newest={it === lastReply || it === lastMine}
              extra={
                retry && !failed && it.message.author.kind === "crew" ? (
                  <ActionButton onClick={retry}>Try again</ActionButton>
                ) : (
                  edit
                )
              }
              onRetry={failed ? retry : undefined}
              onContinue={it === last ? onContinue : undefined}
            />
          );
        }
        if (it.kind === "handoff") return <HandoffLine key={it.key} handoff={it} />;
        if (it.kind === "approval") return <ApprovalCard key={it.key} approval={it.approval} />;
        return <MessageView key={it.key} item={it} selfId={selfId} />;
      })}
    </div>
  );
}

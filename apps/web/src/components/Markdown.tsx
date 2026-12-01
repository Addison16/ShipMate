import { type ReactNode, useMemo, useState } from "react";
import { useUser } from "../auth.js";
import { type ChatApp, chatApp } from "../lib/chat-apps.js";
import { highlight, type TokenKind } from "../lib/highlight.js";
import { type Block, type Inline, parseMarkdown, type TableAlign } from "../lib/markdown.js";
import { panelItem } from "../lib/side-panel.js";
import { CopyButton } from "./CopyButton.js";
import { AppLinkRow, sizeLabel, useAppCode } from "./PublishedApp.js";
import { useRunningApps } from "./RunningApps.js";
import { useSidePanel } from "./SidePanelContext.js";
import { cx, focusRing } from "./ui.js";

function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((n, i) => {
    const key = i;
    switch (n.t) {
      case "text":
        return n.text;
      case "br":
        return <br key={key} />;
      case "code":
        return (
          <code
            key={key}
            className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[0.85em] dark:bg-slate-700/70"
          >
            {n.text}
          </code>
        );
      case "strong":
        return (
          <strong key={key} className="font-semibold">
            {renderInline(n.children)}
          </strong>
        );
      case "em":
        return <em key={key}>{renderInline(n.children)}</em>;
      case "del":
        return <del key={key}>{renderInline(n.children)}</del>;
      case "link":
        return (
          <a
            key={key}
            href={n.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="text-accent-700 underline underline-offset-2 hover:text-accent-900 dark:text-accent-300 dark:hover:text-accent-200"
          >
            {renderInline(n.children)}
          </a>
        );
      default:
        return null;
    }
  });
}

const ALIGN: Record<NonNullable<TableAlign> | "none", string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
  none: "text-left",
};

/** Code blocks are always dark, so one set of colors serves light and dark mode. */
const TOKEN: Record<TokenKind, string> = {
  comment: "text-slate-400 italic",
  string: "text-emerald-300",
  number: "text-amber-300",
  keyword: "text-sky-300",
};

export function CodeBlock({
  lang,
  text,
  openable = false,
  writing = false,
  copyText,
}: {
  lang: string;
  text: string;
  /** What Copy takes, when the block shows only part of it. */
  copyText?: string;
  /** In a chat reply: run an app, or offer to open a page, document or long code beside the chat. */
  openable?: boolean;
  /** The reply is still writing this block. */
  writing?: boolean;
}) {
  const panel = useSidePanel();
  const app = useMemo(
    () => (openable && panel ? chatApp(lang, text) : null),
    [openable, panel, lang, text],
  );
  if (app) return <AppCard app={app} writing={writing} />;
  return <PlainCode lang={lang} text={text} openable={openable} copyText={copyText} />;
}

function PlainCode({
  lang,
  text,
  openable,
  copyText = text,
}: {
  lang: string;
  text: string;
  openable: boolean;
  copyText?: string;
}) {
  const tokens = useMemo(() => highlight(text, lang), [text, lang]);
  const panel = useSidePanel();
  const item = useMemo(
    () => (openable && panel ? panelItem(lang, text) : null),
    [openable, panel, lang, text],
  );
  let offset = 0;
  return (
    <div className="overflow-hidden rounded-md bg-slate-900 text-slate-100 dark:bg-black/50">
      <div className="flex items-center justify-between gap-2 pr-1 pl-3 text-xs text-slate-400">
        <span className="font-mono">{lang || "code"}</span>
        <span className="flex items-center gap-1">
          {item && panel && (
            <button
              type="button"
              onClick={() => panel.openItem(item)}
              aria-label={`Open ${item.title} beside the chat`}
              className={cx(
                "inline-flex min-h-7 items-center whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium text-white hover:bg-white/10",
                focusRing,
              )}
            >
              {item.kind === "code" ? "Open" : "Open preview"}
            </button>
          )}
          <CopyButton
            text={copyText}
            label="Copy code"
            className="text-slate-300 hover:bg-white/10"
          />
        </span>
      </div>
      <pre className="overflow-x-auto px-3 pb-3 font-mono text-[0.85em] leading-relaxed">
        <code>
          {tokens.map((tok) => {
            const k = offset;
            offset += tok.text.length;
            return tok.kind ? (
              <span key={k} className={TOKEN[tok.kind]}>
                {tok.text}
              </span>
            ) : (
              tok.text
            );
          })}
        </code>
      </pre>
    </div>
  );
}

/**
 * An app in a reply: a card to run it beside the chat (full screen on a phone), with its code
 * folded away. Versions of the app are numbered in the order they came.
 */
/** Most of an app's code shown on its card. */
const CODE_PREVIEW = 60_000;

export function AppCard({
  app,
  writing = false,
  messageId,
}: {
  app: ChatApp;
  writing?: boolean;
  /** The reply it came in; given for apps published as files. */
  messageId?: string;
}) {
  const panel = useSidePanel();
  const [code, setCode] = useState(false);
  const source = useAppCode(app, code);
  const versions = panel?.apps.filter((v) => v.key === app.key) ?? [];
  const at = versions.findIndex((v) => v.text === app.text);
  const lines = app.text.split("\n").length;
  // Going in the background (or paused there) while its panel is closed.
  const runner = useRunningApps();
  const user = useUser();
  const going = runner?.running.some(
    (r) => r.scope === panel?.scope && r.app.key === app.key && r.app.text === app.text,
  );
  const open = panel?.open?.kind === "app" && panel.open.app.key === app.key;
  const status = !going || open ? "" : user.preferences.appsInBackground ? "running" : "paused";
  return (
    <div className="not-prose overflow-hidden rounded-lg border border-slate-200 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <div className="flex items-center gap-3 p-2.5">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-md bg-accent-700/10 text-accent-700 dark:bg-accent-400/15 dark:text-accent-300"
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            width="22"
            height="22"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="4" width="18" height="16" rx="2.5" />
            <path d="M3 8.5h18M7 6.25h.01M9.5 6.25h.01M9 13l-2 2 2 2M15 13l2 2-2 2" />
          </svg>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{app.title}</span>
          <span className="block text-xs text-slate-500 dark:text-slate-400">
            {writing
              ? `Writing… ${lines} lines`
              : `App${versions.length > 1 && at !== -1 ? ` · version ${at + 1}` : ""}${app.source ? ` · ${sizeLabel(app.source.size)}` : ""}${status ? ` · ${status}` : ""}`}
          </span>
        </span>
        <button
          type="button"
          disabled={writing}
          onClick={() => panel?.openApp(app)}
          aria-label={`Open the ${app.title} app`}
          className={cx(
            "min-h-9 shrink-0 rounded-md bg-accent-700 px-3.5 text-sm font-medium text-white shadow-sm hover:bg-accent-800 disabled:opacity-50 dark:bg-accent-600 dark:hover:bg-accent-700",
            focusRing,
          )}
        >
          Open
        </button>
      </div>
      <button
        type="button"
        aria-expanded={code}
        onClick={() => setCode(!code)}
        className={cx(
          "flex w-full items-center gap-1 border-t border-slate-200 px-3 py-1.5 text-left text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800",
          focusRing,
        )}
      >
        <span aria-hidden="true">{code ? "▾" : "▸"}</span>
        {code ? "Hide code" : "Show code"}
      </button>
      {code &&
        (source.text !== null ? (
          <PlainCode
            lang={app.lang}
            text={
              source.text.length > CODE_PREVIEW
                ? `${source.text.slice(0, CODE_PREVIEW)}\n\n… (the rest is in the app's Code tab)`
                : source.text
            }
            openable={false}
          />
        ) : (
          <p className="border-t border-slate-200 px-3 py-2 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
            {source.error ?? "Loading…"}
          </p>
        ))}
      {app.source && messageId && <AppLinkRow app={app} messageId={messageId} />}
    </div>
  );
}

function renderBlock(b: Block, key: number): ReactNode {
  switch (b.t) {
    case "p":
      return <p key={key}>{renderInline(b.children)}</p>;
    case "code":
      return <CodeBlock key={key} lang={b.lang} text={b.text} openable writing={b.open} />;
    case "hr":
      return <hr key={key} className="border-slate-200 dark:border-slate-700" />;
    case "table":
      return (
        // Wide tables scroll sideways inside the bubble instead of stretching the page.
        <div key={key} className="max-w-full overflow-x-auto">
          <table className="border-collapse text-[0.92em]">
            <thead>
              <tr>
                {b.head.map((cell, i) => (
                  <th
                    // biome-ignore lint/suspicious/noArrayIndexKey: static parsed content
                    key={i}
                    className={`border-b border-current/25 px-2.5 py-1.5 font-semibold ${ALIGN[b.align[i] ?? "none"]}`}
                  >
                    {renderInline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static parsed content
                <tr key={r} className="border-b border-current/10 last:border-0">
                  {row.map((cell, i) => (
                    <td
                      // biome-ignore lint/suspicious/noArrayIndexKey: static parsed content
                      key={i}
                      className={`px-2.5 py-1.5 align-top ${ALIGN[b.align[i] ?? "none"]}`}
                    >
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "heading": {
      const cls = "font-semibold";
      if (b.level === 1)
        return (
          <h3 key={key} className={`text-lg ${cls}`}>
            {renderInline(b.children)}
          </h3>
        );
      if (b.level === 2)
        return (
          <h4 key={key} className={`text-base ${cls}`}>
            {renderInline(b.children)}
          </h4>
        );
      return (
        <h5 key={key} className={cls}>
          {renderInline(b.children)}
        </h5>
      );
    }
    case "list": {
      const checks = b.checks;
      if (checks) {
        return (
          <ul key={key} className="space-y-1">
            {b.items.map((it, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static parsed content
              <li key={i} className="flex items-start gap-2">
                {checks[i] === null || checks[i] === undefined ? (
                  <span aria-hidden="true" className="w-4 shrink-0 text-center">
                    •
                  </span>
                ) : (
                  <input
                    type="checkbox"
                    checked={checks[i] === true}
                    readOnly
                    disabled
                    aria-label={checks[i] ? "Done" : "Not done"}
                    className="mt-1.5 size-4 shrink-0 accent-accent-600"
                  />
                )}
                <span className="min-w-0">{renderInline(it)}</span>
              </li>
            ))}
          </ul>
        );
      }
      const items = b.items.map((it, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static parsed content
        <li key={i}>{renderInline(it)}</li>
      ));
      return b.ordered ? (
        <ol key={key} start={b.start} className="list-decimal space-y-1 pl-6">
          {items}
        </ol>
      ) : (
        <ul key={key} className="list-disc space-y-1 pl-6">
          {items}
        </ul>
      );
    }
    case "quote":
      return (
        <blockquote
          key={key}
          className="border-l-2 border-slate-300 pl-3 text-slate-600 dark:border-slate-600 dark:text-slate-300"
        >
          {renderInline(b.children)}
        </blockquote>
      );
    default:
      return null;
  }
}

export function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return <div className="space-y-2 break-words">{blocks.map(renderBlock)}</div>;
}

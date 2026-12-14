import { type ServerDetail, validSharedFileName } from "@shipmate/core";
import { useEffect, useRef, useState } from "react";
import { errorMessage, request } from "../api.js";
import { formatBytes } from "../lib/backups.js";
import { copyText } from "../lib/clipboard.js";
import { useResource } from "../lib/useResource.js";
import { NavIcon } from "./icons.js";
import {
  Badge,
  Button,
  Card,
  cx,
  ErrorText,
  focusRing,
  Loading,
  Muted,
  Notice,
  SelectField,
  TextField,
} from "./ui.js";

interface Share {
  id: string;
  path: string;
  expires: string;
}
interface Entry {
  location?: boolean;
  name: string;
  dir: boolean;
  size: number;
  modified: string;
}
interface Listing {
  enabled: boolean;
  path: string;
  entries: Entry[];
  shares: Share[];
  truncated: boolean;
}

const local = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const when = (stamp: string) => <time dateTime={stamp}>{local.format(new Date(stamp))}</time>;
const displayPath = (path: string) =>
  path.startsWith(":") ? `Locations / ${path.slice(1)}` : path;
const child = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

function Folder() {
  return (
    <svg
      aria-hidden="true"
      className="size-5 shrink-0 text-amber-600 dark:text-amber-300"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
    >
      <path
        d="M2 7a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z"
        fill="currentColor"
        fillOpacity=".16"
      />
      <path d="M2 10h20" />
    </svg>
  );
}

function FileIcon({ entry }: { entry: Entry }) {
  if (entry.dir) return <Folder />;
  const image = /\.(jpe?g|png|webp|avif|gif|svg|heic)$/i.test(entry.name);
  return (
    <span
      className={
        image ? "text-violet-600 dark:text-violet-300" : "text-accent-700 dark:text-accent-300"
      }
    >
      <NavIcon name={image ? "camera" : "document"} size={20} />
    </span>
  );
}

export function downloadToken(hash: string) {
  return /^#\/download\/([A-Za-z0-9_-]{43})$/.exec(hash)?.[1] ?? null;
}

// Both attachments stream directly to the browser. The private link stays in
// the fragment until a visitor submits the token in the POST body.
export function SharedDownload({ token }: { token: string }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-linear-to-br from-slate-950 via-slate-900 to-teal-950 p-5">
      <Card className="w-full max-w-md space-y-4 text-center shadow-xl sm:p-8">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300">
          <NavIcon name="download" size={28} />
        </span>
        <h1 className="text-xl font-semibold">A file was shared with you</h1>
        <Muted>This Shipmate link is temporary. Only open files from people you trust.</Muted>
        <form method="post" action="/api/shared/files/download">
          <input type="hidden" name="token" value={token} />
          <Button type="submit" variant="primary" className="w-full">
            <NavIcon name="download" />
            Download file
          </Button>
        </form>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          If the link expires, ask the sender for a new one.
        </p>
      </Card>
    </main>
  );
}

function ShareFile({
  base,
  path,
  changed,
  close,
}: {
  base: string;
  path: string;
  changed: () => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [ttl, setTtl] = useState("1h");
  const [result, setResult] = useState<(Share & { token: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  async function create() {
    setError("");
    setBusy(true);
    try {
      setResult(await request<Share & { token: string }>("POST", `${base}/shares`, { path, ttl }));
      changed();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const url = result ? `${window.location.origin}/#/download/${result.token}` : "";
  return (
    <dialog
      ref={dialog}
      aria-label="Share file"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="m-auto max-h-[90dvh] w-[min(28rem,94vw)] space-y-4 overflow-auto rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-900 shadow-xl backdrop:bg-slate-950/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <h3 className="flex items-center gap-2 text-lg font-semibold">
        <NavIcon name="share" />
        Share file
      </h3>
      <p className="rounded-lg bg-slate-100 p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere] dark:bg-slate-800">
        <bdi>{displayPath(path)}</bdi>
      </p>
      <p>
        <strong>Anyone with the link</strong> can download this file without signing in if they can
        reach your Shipmate address. Revoke access under <strong>Active links</strong>.
      </p>
      {result ? (
        <div className="space-y-2">
          <TextField
            label="Temporary link"
            readOnly
            value={url}
            onFocus={(e) => e.target.select()}
          />
          <p className="text-xs">Expires {when(result.expires)} · Copy before closing.</p>
        </div>
      ) : (
        <SelectField
          label="Link expires in"
          value={ttl}
          onChange={(e) => setTtl(e.target.value)}
          disabled={busy}
        >
          <option value="1h">1 hour</option>
          <option value="24h">24 hours</option>
          <option value="7d">7 days</option>
        </SelectField>
      )}
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={close} disabled={busy}>
          {result ? "Done" : "Cancel"}
        </Button>
        {result ? (
          <Button
            variant="primary"
            onClick={() =>
              void copyText(url).then(
                () => {
                  setCopied(true);
                  setError("");
                },
                () => setError("Clipboard unavailable. Select the link and copy it manually."),
              )
            }
          >
            <NavIcon name={copied ? "check" : "share"} />
            <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
          </Button>
        ) : (
          <Button variant="primary" disabled={busy} onClick={() => void create()}>
            {busy ? "Creating…" : "Create link"}
          </Button>
        )}
      </div>
    </dialog>
  );
}

type FileHost = Pick<ServerDetail, "id" | "name"> & Partial<Pick<ServerDetail, "platform">>;

function Setup({ host }: { host: FileHost }) {
  const [label, setLabel] = useState("Projects");
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  const valid = validSharedFileName(label);
  const target = `/srv/shipmate-files/${host.name}.locations/${label}`;
  return (
    <div className="space-y-3 text-sm leading-relaxed">
      <Notice>
        <strong>Choose the files or folders you want to share.</strong> Keep system folders, app
        data, keys, backups and connector files private. Leave the server root unmapped.
      </Notice>
      <ol className="list-decimal space-y-3 pl-5">
        <li>
          {host.platform === "unraid" ? (
            <strong>Unraid → Docker → Shipmate → Edit.</strong>
          ) : host.platform === "truenas" ? (
            <strong>Open the storage settings for the Shipmate app.</strong>
          ) : (
            <strong>Open Shipmate’s container settings.</strong>
          )}{" "}
          Add the variable <code className="font-semibold">SHIPMATE_FILE_ROOT</code> with value{" "}
          <code>/srv/shipmate-files</code> once.
        </li>
        <li>
          Add a path. For <strong>Host path</strong>, choose an existing folder or file on the
          machine running Shipmate. If the files live elsewhere, mount the share there first.
          <div className="my-2 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900">
            <TextField
              label="Folder label or exact filename"
              value={label}
              maxLength={255}
              spellCheck={false}
              hint="Give each folder a different label. For a single file, keep its original name and extension."
              onChange={(e) => {
                setLabel(e.target.value);
                setError("");
                setCopied("");
              }}
            />
            {valid ? (
              <>
                <p className="font-medium">Container path</p>
                <code className="block select-all break-all rounded-lg bg-slate-950 p-2 text-xs text-teal-100">
                  {target}
                </code>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-amber-800 dark:text-amber-300">
                    Access mode · Read Only
                  </strong>
                  <Button
                    size="sm"
                    onClick={() =>
                      void copyText(target).then(
                        () => {
                          setCopied(target);
                          setError("");
                        },
                        () => setError("Select the path above and copy it manually."),
                      )
                    }
                  >
                    <NavIcon name={copied === target ? "check" : "document"} size={14} />
                    <span aria-live="polite">
                      {copied === target ? "Copied" : "Copy container path"}
                    </span>
                  </Button>
                </div>
              </>
            ) : (
              <Muted>
                Use a short name without slashes or colons. Hidden files, credentials and other
                sensitive names are blocked.
              </Muted>
            )}
            <ErrorText>{error}</ErrorText>
          </div>
        </li>
        <li>
          Repeat for each location, apply and restart Shipmate. Open{" "}
          <strong>Servers → Files</strong> and select <strong>Share</strong> next to a file.
        </li>
      </ol>
    </div>
  );
}

export function ServerFiles({ host }: { host: FileHost }) {
  return <Explorer key={host.id} host={host} />;
}

function Explorer({ host }: { host: FileHost }) {
  const { id } = host;
  const [path, setPath] = useState("");
  const [filter, setFilter] = useState("");
  const linksHeading = useRef<HTMLHeadingElement>(null);
  const [sharing, share] = useState<string | null>(null);
  const [revoking, revoke] = useState("");
  const [error, setError] = useState("");
  const base = `/api/servers/${encodeURIComponent(id)}/files`;
  const listing = useResource(
    () => request<Listing>("GET", `${base}?path=${encodeURIComponent(path)}`),
    [base, path],
  );
  const data = listing.data;
  const parts = path ? path.split("/") : [];
  const entries =
    data?.path === path
      ? data.entries.filter((item) => item.name.toLowerCase().includes(filter.trim().toLowerCase()))
      : [];
  const links = data?.shares ?? [];
  function open(folder: string) {
    setFilter("");
    setError("");
    setPath(folder);
  }
  async function remove(link: Share) {
    if (
      !window.confirm(
        `Revoke this link to ${displayPath(link.path)}? Existing downloads will remain with recipients.`,
      )
    )
      return;
    revoke(link.id);
    try {
      setError("");
      await request("DELETE", `${base}/shares/${encodeURIComponent(link.id)}`);
      await listing.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      revoke("");
    }
  }
  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Folder />
          <h3 className="font-semibold">File explorer</h3>
          <Badge tone="accent">Read only</Badge>
          {links.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="text-accent-700 dark:text-accent-300"
              onClick={() => linksHeading.current?.focus()}
            >
              <NavIcon name="share" size={15} />
              Active links ({links.length})
            </Button>
          )}
          <Button
            className="ml-auto"
            variant="ghost"
            size="sm"
            aria-label="Refresh files"
            disabled={listing.loading}
            onClick={() => void listing.reload()}
          >
            <NavIcon name="refresh" />
          </Button>
        </div>
        {data?.enabled === false && <Setup host={host} />}
        {data?.enabled && (
          <details className="text-sm">
            <summary className="mb-2 cursor-pointer font-medium text-accent-700 dark:text-accent-300">
              Add another folder or file
            </summary>
            <Setup host={host} />
          </details>
        )}
        {(data?.enabled || path) && (
          <nav
            aria-label="Folder path"
            className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-2 text-sm dark:bg-slate-800"
          >
            {["All files", ...parts].map((part, i) => (
              <span
                className="flex min-w-0 items-center gap-1"
                key={i === 0 ? "" : parts.slice(0, i).join("/")}
              >
                {i > 0 && <NavIcon name="chevron" size={14} />}
                <button
                  type="button"
                  aria-current={i === parts.length ? "location" : undefined}
                  className={cx(
                    focusRing,
                    "min-w-0 rounded px-1.5 py-1 text-left whitespace-pre-wrap hover:underline",
                    i === parts.length ? "font-semibold" : "text-accent-700 dark:text-accent-300",
                  )}
                  onClick={() => open(parts.slice(0, i).join("/"))}
                >
                  <bdi>{displayPath(part)}</bdi>
                </button>
              </span>
            ))}
          </nav>
        )}
        <ErrorText>{listing.error}</ErrorText>
        {listing.loading && <Loading />}
        {data?.enabled && data.path === path && !listing.loading && !listing.error && (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <TextField
                className="min-w-0 flex-1"
                type="search"
                label="Search this folder"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter by name"
              />
              <span
                role="status"
                className="pb-2 text-xs tabular-nums text-slate-600 dark:text-slate-300"
              >
                {entries.length} {entries.length === 1 ? "item" : "items"}
              </span>
            </div>
            {data.truncated && (
              <Notice>
                Only the first 1,000 entries were scanned. Organize large folders into smaller ones
                to see everything.
              </Notice>
            )}
            <ul className="divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-700 dark:border-slate-700">
              {entries.map((entry) => {
                const target = entry.location ? `:${entry.name}` : child(path, entry.name);
                return (
                  <li className="flex flex-wrap items-center gap-2 py-3" key={target}>
                    <FileIcon entry={entry} />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      {entry.dir ? (
                        <button
                          type="button"
                          onClick={() => open(target)}
                          className={cx(
                            focusRing,
                            "flex max-w-full items-center gap-1 rounded text-left text-sm font-semibold whitespace-pre-wrap hover:underline",
                          )}
                        >
                          <bdi className="min-w-0">{entry.name}</bdi>
                          <NavIcon name="chevron" size={15} />
                        </button>
                      ) : (
                        <p className="text-sm font-medium whitespace-pre-wrap">
                          <bdi>{entry.name}</bdi>
                        </p>
                      )}
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {entry.location && "Mapped · "}
                        {entry.dir ? "Folder" : formatBytes(entry.size)} · {when(entry.modified)}
                      </p>
                    </div>
                    {!entry.dir && (
                      <div className="flex w-full flex-wrap justify-end gap-2 @md:w-auto">
                        <form method="post" action={`${base}/download`}>
                          <input type="hidden" name="path" value={target} />
                          <Button
                            type="submit"
                            size="sm"
                            className="min-h-9"
                            aria-label={`Download ${entry.name}`}
                          >
                            <NavIcon name="download" size={15} />
                            Download
                          </Button>
                        </form>
                        <Button
                          size="sm"
                          className="min-h-9"
                          aria-label={`Share ${entry.name}`}
                          aria-haspopup="dialog"
                          onClick={() => share(target)}
                        >
                          <NavIcon name="share" size={15} />
                          Share
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {!entries.length && (
              <Muted>
                {filter ? "No matching names in this folder." : "No visible files or folders here."}
              </Muted>
            )}
          </>
        )}
      </Card>
      {(data?.enabled || links.length > 0) && (
        <Card className="space-y-2">
          <h3
            ref={linksHeading}
            tabIndex={-1}
            className="flex scroll-mt-24 items-center gap-2 rounded font-semibold focus-visible:outline-accent-600"
          >
            <NavIcon name="share" />
            Active links <Badge>{links.length}</Badge>
          </h3>
          <ErrorText>{error}</ErrorText>
          {!links.length ? (
            <Muted>Use Share next to a file to create a temporary download link.</Muted>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-700">
              {links.map((link) => (
                <li key={link.id} className="flex flex-wrap items-center gap-2 py-2">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="whitespace-pre-wrap">
                      <bdi>{displayPath(link.path)}</bdi>
                    </p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      Expires {when(link.expires)}
                    </p>
                  </div>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={!!revoking}
                    onClick={() => void remove(link)}
                  >
                    {revoking === link.id ? "Revoking…" : "Revoke"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {sharing && (
        <ShareFile
          base={base}
          path={sharing}
          changed={() => void listing.reload()}
          close={() => share(null)}
        />
      )}
    </div>
  );
}

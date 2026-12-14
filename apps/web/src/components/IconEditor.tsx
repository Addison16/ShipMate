import type { AppIcon, HostedAppDto } from "@shipmate/core";
import { type ReactNode, useRef, useState } from "react";
import { errorMessage, request } from "../api.js";
import { useThemeList } from "../appearance.js";
import { useUser } from "../auth.js";
import { hostedAppsApi, hostedAppUrl } from "../lib/hosted-apps.js";
import { Button, ErrorText } from "./ui.js";

// Centre-crop locally so the original photo and its metadata never leave the browser.
async function crop(file: File) {
  if (!["image/png", "image/webp", "image/jpeg"].includes(file.type) || file.size > 12_000_000)
    throw new Error("Choose a PNG, JPEG or WebP up to 12 MB.");
  const image = await createImageBitmap(file);
  try {
    const side = Math.min(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 384;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser could not resize the picture.");
    ctx.drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      384,
      384,
    );
    return canvas.toDataURL("image/png").split(",")[1] ?? "";
  } finally {
    image.close();
  }
}

function IconEditor({
  src,
  custom,
  save,
  title,
  children,
}: {
  src: string;
  custom: boolean;
  save: (icon: string | null) => Promise<void>;
  title: string;
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function apply(file: File | null) {
    setBusy(true);
    setError(null);
    try {
      await save(file ? await crop(file) : null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
      <div className="flex items-center gap-3">
        <img
          src={src}
          alt=""
          width="56"
          height="56"
          className="size-14 shrink-0 rounded-xl shadow-sm"
        />
        <div className="min-w-0 space-y-2">
          <p className="text-sm font-medium">{title}</p>
          <div className="flex flex-wrap gap-2">
            <input
              type="file"
              hidden
              ref={input}
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const f = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (f) void apply(f);
              }}
            />
            <Button size="sm" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? "Saving…" : "Upload icon"}
            </Button>
            {custom && (
              <Button size="sm" disabled={busy} onClick={() => void apply(null)}>
                Reset
              </Button>
            )}
          </div>
        </div>
      </div>
      {children}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

async function saveSite(icon: AppIcon | string | null) {
  await request("PUT", "/api/site-icon", { icon });
  window.location.reload();
}

export function AppIconEditor({
  app,
  changed,
}: {
  app: HostedAppDto;
  changed: (a: HostedAppDto) => void;
}) {
  const owner = useUser().role === "owner";
  const [error, setError] = useState<string | null>(null);
  if (!app.iconRevision) return null;
  const base = `${hostedAppUrl(app.slug)}/icons/${app.iconRevision}`;
  async function copyToHomepage() {
    if (
      !window.confirm(
        "Make a public copy of this icon for the Shipmate homepage? Everyone will see it, even after you stop sharing this app.",
      )
    )
      return;
    try {
      const r = await fetch(`${base}/512.png`);
      if (!r.ok) throw new Error("Reload to get the latest icon.");
      await saveSite(await crop(new File([await r.blob()], "app.png", { type: "image/png" })));
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <IconEditor
      title={app.customIcon ? "Custom bookmark icon" : "App bookmark icon"}
      custom={!!app.customIcon}
      src={`${base}/180.png`}
      save={async (icon) => changed((await hostedAppsApi.update(app.id, { icon })).app)}
    >
      {owner && (
        <div className="mt-2">
          <Button size="sm" onClick={() => void copyToHomepage()}>
            Use on homepage
          </Button>
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      {app.customIcon && <p className="mt-2 text-xs">Reset to use the latest AI design.</p>}
    </IconEditor>
  );
}

export function SiteIconEditor() {
  const { themes } = useThemeList();
  const [error, setError] = useState<string | null>(null);
  const custom = !!document.querySelector('meta[name="shipmate-site-icon"]');
  const src =
    document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')?.href ??
    "/icons/apple-touch-icon.png";
  return (
    <div className="mt-6">
      <IconEditor title="Homepage icon · everyone" src={src} custom={custom} save={saveSite}>
        <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          Upload a square image or ask the Captain for a logo with{" "}
          <strong>Make a custom theme</strong> below. Choose its logo here to change the public tab,
          bookmark and Home Screen icon. Saving reloads this page.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {themes
            ?.filter((t) => t.logo)
            .map((t) => (
              <Button
                key={t.id}
                size="sm"
                onClick={() =>
                  void saveSite({ svg: t.logo, accent: t.accent }).catch((e) =>
                    setError(errorMessage(e)),
                  )
                }
              >
                Use {t.name} logo
              </Button>
            ))}
        </div>
        <ErrorText>{error}</ErrorText>
      </IconEditor>
    </div>
  );
}

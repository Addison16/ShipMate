import { createHash } from "node:crypto";
import { type AppIcon, logoTileSvg, MAX_LOGO_LENGTH, sanitizeLogoSvg } from "@shipmate/core";
import type { FastifyReply } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { HttpError } from "../auth.js";

export const Mark = z.object({
  svg: z.string().max(MAX_LOGO_LENGTH),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i),
});
export const Upload = z
  .string()
  .min(12)
  .max(850_000)
  .regex(/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/);
export const revision = (data: string) =>
  createHash("sha256").update(data).digest("hex").slice(0, 16);

export function validateMark(icon: AppIcon): AppIcon {
  const mark = Mark.parse(icon);
  const clean = sanitizeLogoSvg(mark.svg);
  if ("error" in clean) throw new HttpError(400, clean.error);
  return { ...mark, svg: clean.svg };
}

// Store only square, opaque PNGs. Never serve SVG markup supplied by an agent or user.
export async function normalizeIcon(input: string | AppIcon): Promise<string> {
  try {
    let image: Buffer;
    if (typeof input === "string") {
      image = Buffer.from(Upload.parse(input), "base64");
      if (image.readUInt32BE(8) !== 13 || image.toString("ascii", 12, 16) !== "IHDR")
        throw new Error();
    } else {
      const { svg, accent } = validateMark(input);
      image = Buffer.from(
        logoTileSvg(svg, accent)
          .replace('rx="14"', "")
          .replace("<svg ", '<svg width="512" height="512" '),
      );
    }
    const png = await sharp(image, { limitInputPixels: 4_194_304, failOn: "warning" })
      .resize(512, 512)
      .flatten({ background: "#0f172a" })
      .png()
      .toBuffer();
    return png.toString("base64");
  } catch {
    throw new HttpError(400, "Use a valid square image or a simple SVG theme logo.");
  }
}

// Inline HTML and JSX apps can carry the same mark as publish_app.
export function inlineIcon(source: string): AppIcon | undefined {
  const start = source.indexOf("shipmate-icon ");
  if (start < 0) return;
  const m = /^shipmate-icon (#[0-9a-f]{6})\s+(<svg\b[\s\S]*?<\/svg>)/i.exec(
    source.slice(start, start + MAX_LOGO_LENGTH + 32),
  );
  if (m?.[1] && m[2]) return { accent: m[1], svg: m[2] };
}

type IconRow = {
  slug: string;
  title: string;
  generatedIcon: string | null;
  customIcon: string | null;
};
export function appIcon(row: IconRow) {
  const png = row.customIcon ?? row.generatedIcon;
  return { png, rev: revision(png ?? row.slug) };
}

// An individual, mirrored mosaic for older apps and builds without a custom mark.
function fallback(hash: string): Buffer {
  const cells = Array.from(hash.slice(0, 15), (c, i) => {
    const x = i % 3,
      y = Math.floor(i / 3);
    if (parseInt(c, 16) < 8 && i !== 8) return "";
    return [...new Set([x, 4 - x])]
      .map((a) => `<rect x="${6 + a * 8}" y="${6 + y * 8}" width="7" height="7" rx="2"/>`)
      .join("");
  }).join("");
  const bg = ["#0369a1", "#4338ca", "#7e22ce", "#0f766e", "#be185d", "#b45309"][
    parseInt(hash.slice(-2), 16) % 6
  ];
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 51 51"><rect width="51" height="51" fill="${bg}"/><g fill="white">${cells}</g></svg>`,
  );
}

export function iconLinks(base: string) {
  return (
    `<link rel="icon" href="${base}/32.png" type="image/png" sizes="32x32">` +
    `<link rel="apple-touch-icon" sizes="180x180" href="${base}/180.png">` +
    `<link rel="manifest" href="${base}/manifest.webmanifest" crossorigin="use-credentials">`
  );
}

export function siteShell(html: string, png?: string | null) {
  if (!png) return html;
  return html
    .replace(/<link\b[^>]*\brel="(?:icon|manifest|apple-touch-icon)"[^>]*>/gi, "")
    .replace(
      "</head>",
      `<meta name="shipmate-site-icon" content="${revision(png)}">${iconLinks(`/site-icon/${revision(png)}`)}</head>`,
    );
}

export async function serveIcon(
  reply: FastifyReply,
  asset: string,
  png: string | null,
  title: string,
  slug?: string,
) {
  reply
    .header("cache-control", slug ? "private, no-store" : "public, max-age=86400")
    .header("x-content-type-options", "nosniff")
    .header("x-robots-tag", "noindex");
  if (asset === "manifest.webmanifest") {
    const start = slug ? `../../../${slug}` : "../../";
    return reply.type("application/manifest+json").send(
      JSON.stringify({
        name: title,
        short_name: title,
        start_url: start,
        scope: start,
        display: "standalone",
        background_color: "#0f172a",
        theme_color: "#0f766e",
        icons: [192, 512].map((size) => ({
          src: `${size}.png`,
          type: "image/png",
          sizes: `${size}x${size}`,
        })),
      }),
    );
  }
  if (!/^(32|180|192|512)\.png$/.test(asset)) return reply.code(404).send();
  const size = parseInt(asset, 10);
  const source = png ? Buffer.from(png, "base64") : fallback(revision(slug ?? ""));
  const result = await sharp(source).resize(size, size).png().toBuffer();
  return reply.type("image/png").send(result);
}

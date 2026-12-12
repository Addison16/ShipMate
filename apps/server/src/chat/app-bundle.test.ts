import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bundleApp } from "./app-bundle.js";

function folder() {
  const top = mkdtempSync(join(tmpdir(), "app-bundle-"));
  const root = join(top, "crew");
  mkdirSync(root);
  return { top, root, opts: { bases: [root], roots: [root] } };
}

describe("apps written as files", () => {
  it("refuses a page that links outside the folder", async () => {
    const { top, root, opts } = folder();
    writeFileSync(join(top, "secret.html"), "<p>outside</p>");
    mkdirSync(join(root, "app"));
    symlinkSync(join(top, "secret.html"), join(root, "app", "index.html"));
    await expect(bundleApp("app", opts)).rejects.toThrow(/outside your working folder/);
    mkdirSync(join(root, "app2"));
    symlinkSync(join(top, "secret.html"), join(root, "app2", "page.html"));
    await expect(bundleApp("app2", opts)).rejects.toThrow(/outside your working folder/);
  });

  it.each([
    ['<script src="missing.js"></script>', /missing.js/],
    ['<link rel="stylesheet" href="game.css">', /game.css/],
    ['<img src="player.png">', /player.png/],
    ["<script>const invalid = ;</script>", /syntax/],
    ['<script type="module">import "https://example.com/code.js"</script>', /offline/],
    ['<script type="module">let broken=;</script>', /could not be put together/],
    ['<script src=".hidden.js"></script>', /unavailable/],
    ['<script src="dir"></script>', /unavailable/],
  ] as const)("rejects an incomplete offline build containing %s", async (html, error) => {
    const { root, opts } = folder();
    writeFileSync(join(root, "index.html"), html);
    writeFileSync(join(root, ".hidden.js"), "hidden()");
    mkdirSync(join(root, "dir"));
    await expect(bundleApp("index.html", opts)).rejects.toThrow(error);
  });

  it("keeps inert data and embeds a media reference in the correct attribute", async () => {
    const { root, opts } = folder();
    const inert =
      '<!-- <script src="no.js"></script> --><script type="application/json">{"outside":false}</script>';
    writeFileSync(
      join(root, "index.html"),
      inert +
        '<img alt="a &amp; b.png" src="a &amp; b.png"><script data-src="old.js">start()</script>',
    );
    writeFileSync(join(root, "a & b.png"), "test");
    const result = await bundleApp("index.html", opts);
    expect(result.html).toContain(inert);
    expect(result.html).toContain('<img alt="a &amp; b.png" src="data:image/png;base64,');
    expect(result.html).toContain("start()");
  });

  it("runs deferred scripts after the page, in order", async () => {
    const { root, opts } = folder();
    mkdirSync(join(root, "app"));
    writeFileSync(
      join(root, "app", "index.html"),
      '<!doctype html><html><head><title>T</title><script defer src="a.js"></script><script src="now.js"></script><script defer src="b.js"></script></head><body><p id="x"></p></body></html>',
    );
    writeFileSync(join(root, "app", "a.js"), "first()");
    writeFileSync(join(root, "app", "b.js"), "second()");
    writeFileSync(join(root, "app", "now.js"), "early()");
    const { html } = await bundleApp("app", opts);
    const at = (s: string) => html.indexOf(s);
    expect(at("early()")).toBeLessThan(at('<p id="x">'));
    expect(at('<p id="x">')).toBeLessThan(at("first()"));
    expect(at("first()")).toBeLessThan(at("second()"));
    expect(at("second()")).toBeLessThan(at("</body>"));
  });

  it("lets code name a picture the page also shows", async () => {
    const { root, opts } = folder();
    mkdirSync(join(root, "app"));
    writeFileSync(
      join(root, "app", "index.html"),
      '<!doctype html><html><head><title>T</title></head><body><img src="fish.svg"><script>new Image().src = "fish.svg"</script></body></html>',
    );
    writeFileSync(join(root, "app", "fish.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
    const { html } = await bundleApp("app", opts);
    expect(html).toContain('<img src="data:image/svg+xml;base64,');
    expect(html).toContain('"fish.svg":"data:image/svg+xml;base64,');
  });

  it("keeps to the size it is given, before reading a file too big for it", async () => {
    const { root, opts } = folder();
    mkdirSync(join(root, "app"));
    writeFileSync(
      join(root, "app", "index.html"),
      '<!doctype html><html><head><title>T</title></head><body><audio src="song.mp3"></audio></body></html>',
    );
    writeFileSync(join(root, "app", "song.mp3"), Buffer.alloc(3_000_000, 1));
    // Over the old 2.5 MB cap, well under the default.
    const { html } = await bundleApp("app", opts);
    expect(html.length).toBeGreaterThan(4_000_000);
    await expect(bundleApp("app", { ...opts, maxChars: 1_000_000 })).rejects.toThrow(
      /over the 1 MB limit.*Settings, Chat and apps/,
    );
  });
});

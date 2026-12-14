import type { PublishedAppRef } from "@shipmate/core";
import { describe, expect, it } from "vitest";
import { appFileName, appVersions, chatApp, publishedApp, publishedApps } from "./chat-apps.js";

const page = (title: string, body = "<script>go()</script>") =>
  `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;

describe("apps in a chat", () => {
  it("finds pages with scripts and whole pages, but leaves snippets as code", () => {
    expect(chatApp("html", page("Tip calculator"))).toMatchObject({
      key: "tip calculator",
      title: "Tip calculator",
      flavor: "html",
    });
    expect(chatApp("html", "<div>hi</div><script>x()</script>")?.title).toBe("App");
    expect(chatApp("html", "<p>hi</p>")).toBeNull();
    expect(chatApp("", "<p>hi</p>")).toBeNull();
    expect(chatApp("", page("Untagged"))?.flavor).toBe("html");
    expect(chatApp("svg", "<svg></svg>")).toBeNull();
    expect(chatApp("python", "print(1)")).toBeNull();
    expect(chatApp("app", "<h1>Board</h1><p>x</p>")?.title).toBe("Board");
  });

  it("finds React components and names them", () => {
    const counter = `import { useState } from "react";\nexport default function CounterGame() {\n  const [n, setN] = useState(0);\n  return <button onClick={() => setN(n + 1)}>{n}</button>;\n}`;
    expect(chatApp("jsx", counter)).toMatchObject({
      title: "Counter Game",
      flavor: "react",
      lang: "jsx",
    });
    expect(chatApp("tsx", `// Title: Habit tracker\n${counter}`)).toMatchObject({
      title: "Habit tracker",
      lang: "tsx",
    });
    expect(chatApp("jsx", "function App() { return <div/>; }")?.title).toBe("App");
    // Plain JavaScript and code with no component stay code.
    expect(chatApp("js", counter)).toBeNull();
    expect(chatApp("jsx", "const add = (a, b) => a + b;")).toBeNull();
  });

  it("counts versions in order and skips a block still being written", () => {
    const v1 = `Here it is:\n\n\`\`\`html\n${page("Timer")}\n\`\`\``;
    const v2 = `Better:\n\n\`\`\`html\n${page("Timer", "<script>v2()</script>")}\n\`\`\``;
    const other = `\`\`\`html\n${page("Quiz")}\n\`\`\``;
    const writing = `\`\`\`html\n${page("Timer", "<script>v3(")}`;
    const versions = appVersions([
      { id: "a", text: v1 },
      { id: "b", text: "no code here" },
      { id: "c", text: other },
      { id: "d", text: v2 },
      { id: "e", text: writing },
    ]);
    expect(versions.map((v) => `${v.key}@${v.messageId}`)).toEqual([
      "timer@a",
      "quiz@c",
      "timer@d",
    ]);
  });

  it("counts apps published as files among the versions, by title", () => {
    const ref: PublishedAppRef = {
      id: "a1",
      title: "Timer",
      icon: {
        accent: "#1234ef",
        svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>',
      },
      size: 120_000,
      files: 7,
      link: "members",
      linkFor: "u1",
    };
    const versions = appVersions([
      { id: "a", text: `\`\`\`html\n${page("Timer")}\n\`\`\`` },
      { id: "b", text: "Here it is.", meta: { apps: [ref, { id: 5 }, { id: "x", title: "" }] } },
    ]);
    expect(versions.map((v) => `${v.key}@${v.messageId}`)).toEqual(["timer@a", "timer@b"]);
    expect(versions[1]?.source).toEqual(ref);
    expect(publishedApps({ apps: [ref] }).map(publishedApp)[0]?.source?.icon).toEqual(ref.icon);
    // The same app object every time, so a screen showing it keeps it.
    expect(publishedApp(ref)).toBe(publishedApp({ ...ref }));
    expect(publishedApps({ apps: [{ id: "y", title: "Pond", link: "link" }] })).toEqual([
      { id: "y", title: "Pond", size: 0, files: 1 },
    ]);
  });

  it("drops malformed artwork without losing the published app or its sharing settings", () => {
    const app = { id: "b1", title: "Timer", link: "members", linkFor: "me", files: 2, size: 230 };
    const svg = '<svg viewBox="0 0 24 24"><path d="M1 2L3 4"/></svg>';
    for (const icon of [
      null,
      "bad",
      { accent: "#abcdef", svg: 5 },
      { accent: "#123", svg },
      { accent: "#abcdef", svg: '<svg viewBox="0 0 24 24"><script/></svg>' },
      { accent: "#abcdef", svg: " ".repeat(20000) + svg },
    ]) {
      expect(publishedApps({ apps: [{ ...app, icon }] })).toEqual([app]);
    }
  });

  it("saves under a file name that fits", () => {
    const html = chatApp("html", page("Tip calculator!"));
    expect(html && appFileName(html)).toBe("tip-calculator.html");
    const react = chatApp("tsx", "export default function App() { return <div/>; }");
    expect(react && appFileName(react)).toBe("app.tsx");
  });
});

describe("Tailwind in page apps", () => {
  it("is spotted from its class names alone", async () => {
    const { usesTailwind } = await import("./app-frame.js");
    expect(
      usesTailwind('<div class="flex items-center gap-2 p-4 rounded-xl bg-slate-100">x</div>'),
    ).toBe(true);
    expect(usesTailwind('<div class="card"><p class="note big">x</p></div>')).toBe(false);
  });
});

describe("shared app addresses", () => {
  it("sit next to the app, under a sub-path too", async () => {
    const { hostedAppUrl } = await import("./hosted-apps.js");
    expect(hostedAppUrl("tip-ab12", { origin: "https://s.example", pathname: "/" })).toBe(
      "https://s.example/apps/tip-ab12",
    );
    expect(
      hostedAppUrl("tip-ab12", { origin: "https://h.example", pathname: "/shipmate/index.html" }),
    ).toBe("https://h.example/shipmate/apps/tip-ab12");
  });

  it("reads which app a sign-in address should open", async () => {
    const { signInAppSlug } = await import("./hosted-apps.js");
    expect(signInAppSlug("#/apps/tip-ab12")).toBe("tip-ab12");
    expect(signInAppSlug("#/apps/")).toBeNull();
    expect(signInAppSlug("#/apps/x/../../evil")).toBeNull();
    expect(signInAppSlug("#/settings")).toBeNull();
  });
});

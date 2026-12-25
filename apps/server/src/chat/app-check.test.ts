import { appBuildRequest } from "@shipmate/core";
import { describe, expect, it } from "vitest";
import { effortFor } from "../local-reasoning.js";
import { LocalTools } from "../local-tools.js";
import { appProblem, checkedPage, replyApps } from "./app-check.js";

const block = (code: string, lang = "html", fence = "```") =>
  [fence + lang, code, fence].join("\r\n");
const game = (js: string) => block(`<!doctype html><title>Orbits</title>\n<script>${js}</script>`);
const ok = game('document.title = "in orbit"');

describe("planning a chat app", () => {
  it.each([
    "Make me a game",
    "I’d like a puzzle game",
    "build a tiny app",
    "Create a tip calculator",
    "Build a GPU tycoon",
    "Build a landing page",
    "Create an interactive web page",
    "Make an HVAC simulator",
    'Change the "Orbits" app: add levels',
    'The "Orbits" app shows this error:\nundefined\nPlease fix it.',
  ])("plans %s with the allowed file tools visible", (prompt) => {
    expect(appBuildRequest(prompt)).toBe(true);
    expect(effortFor("auto", prompt)).not.toBe("direct");
    expect(effortFor("off", prompt)).toBe("direct");
    const tools = new LocalTools(prompt, false);
    for (const name of [
      "ask_person",
      "write",
      "edit",
      "read",
      "publish_app",
      "search_web",
      "read_web_page",
    ])
      expect(tools.visible(name)).toBe(true);
    expect(new LocalTools(prompt, false, false).visible("publish_app")).toBe(false);
  });
  it.each([
    "Which app should I use?",
    "How do I make a game?",
    'Fix issue #12 in acme/app: "It breaks" (https://github.com/acme/app/issues/12).',
    "What is game theory?",
    "Make me a sandwich",
    "Hello",
  ])("leaves %s alone", (prompt) => {
    expect(appBuildRequest(prompt)).toBe(false);
    expect(new LocalTools(prompt, false).visible("publish_app")).toBe(false);
  });
});

describe("checking complete apps in a reply", () => {
  it("uses the preview's fences, ignores examples and checks later apps", async () => {
    const example = block("const x = ;", "js");
    const second = block("<script>const x = ;</script>", "htm", "~~~~");
    const list = replyApps([example, ok, second].join("\n"));
    expect(list).toHaveLength(2);
    expect(await appProblem(list)).toMatch(/App 2: JavaScript syntax.*line 1/);
    expect(await appProblem(replyApps(ok.slice(0, -3)))).toMatch(/unfinished/);
    expect(await appProblem(replyApps(game("const value = ;")))).toMatch(/line 2/);
    expect(replyApps(block("<span>tiny</span>"))).toEqual([]);
    expect(replyApps(block("<svg></svg>", "app"))).toEqual([]);
  });
  it("never runs scripts or treats comments, templates or JSON as code", async () => {
    await expect(
      checkedPage(`<!-- <script src="old.js"></script> -->
      <template><script>not js!</script></template>
      <script type="application/json">{"level": 4}</script>
      <script data-name="a > b">throw new Error("would throw if executed")</script>`),
    ).resolves.toHaveLength(1);
    await expect(checkedPage("<script>const a=1")).rejects.toThrow(/Missing <\/script>/);
    await expect(checkedPage("<script>return 2</script>")).rejects.toThrow(/syntax/);
  });
  it("parses inline click handlers as functions", async () => {
    await checkedPage('<button onclick="return false">OK</button>');
    const broken = replyApps(block('<html><button onclick="play(">Play</button></html>'));
    const fixed = replyApps(block('<html><button onclick="alert(1)">Play</button></html>'));
    expect(await appProblem(fixed, broken)).toBeUndefined();
    await expect(checkedPage('<button onclick="tap(">Broken</button>')).rejects.toThrow(/onclick/);
  });
  it("allows built-in kits but flags offline dependencies and invalid JSX", async () => {
    await checkedPage(`<script src="https://cdn.tailwindcss.com"></script>
      <script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
      <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
      <script type="text/babel">ReactDOM.render(<b>ok</b>, root)</script>`);
    await expect(checkedPage('<script src="x.js"></script>')).rejects.toThrow(/x.js/);
    await expect(
      checkedPage('<script src="https://example.org/three.js"></script>'),
    ).rejects.toThrow(/offline/);
    await expect(checkedPage('<link rel="stylesheet" href="base.css">')).rejects.toThrow(
      /base.css/,
    );
    await expect(
      checkedPage('<script type="module">import "./engine.js"</script>'),
    ).rejects.toThrow(/engine.js/);
    await expect(checkedPage('<img src="badge.png">')).rejects.toThrow(/badge.png/);
    await expect(checkedPage('<script type="text/babel">const x=<p></b></script>')).rejects.toThrow(
      /syntax/,
    );
  });
  it("supports TSX and React and rejects unresolvable imports or no component", async () => {
    const jsx = (code: string) => appProblem(replyApps(block(code, "jsx")));
    expect(
      await appProblem(
        replyApps(
          block("export default function App(){const n:number=2;return <b>{n}</b>}", "tsx"),
        ),
      ),
    ).toBeUndefined();
    expect(await jsx('import React from "react";const App = () => <p />')).toBeUndefined();
    expect(await jsx('import React from "react"; const X=()=> <p/>')).toMatch(/entry point/);
    expect(
      await jsx('import Icon from "lucide-react";export default function App(){return <Icon/>}'),
    ).toContain("lucide-react");
    expect(await jsx("export default function App(){return <div>")).toContain("syntax");
  });
  it("does not accept a missing, renamed or broken app in a replacement", async () => {
    const both = replyApps([ok, ok].join("\n"));
    expect(await appProblem(replyApps(ok), both)).toMatch(/dropped/);
    expect(await appProblem(replyApps(ok.replace("Orbits", "Stars")), replyApps(ok))).toMatch(
      /changed/,
    );
    expect(await appProblem(replyApps([ok, game("if (")].join("\n")), both)).toMatch(/syntax/);
  });
});

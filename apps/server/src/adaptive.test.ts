import { browserClick, browserEvaluate, browserNavigate, browserSnapshot } from "@shipmate/core";
import { describe, expect, it } from "vitest";
import { bareTradeTerm, WorkPlan } from "./local-case.js";
import { LocalTools } from "./local-tools.js";
import { checkMath, compareReadings } from "./measurements.js";
import { researchFor, TurnEvidence } from "./research.js";
import { confirmsSolution } from "./solutions.js";

describe("local preview navigation", () => {
  const page = { url: "http://127.0.0.1:8765/?v=offlinefix3" };
  const refused = `### Error\nError: browserBackend.callTool: net::ERR_CONNECTION_REFUSED at ${page.url}`;

  it("lets the agent reopen the identical URL after a slow startup and clears the failure on success", () => {
    const tools = new LocalTools("Check my preview", false);
    expect(tools.before("visit", browserNavigate, page)).toBeUndefined();
    tools.result("visit", true, refused);
    expect(tools.recovery).toContain("retry the same URL");
    expect(tools.recovery).not.toContain("offlinefix3");
    expect(tools.before("retry", browserNavigate, page)).toBeUndefined();
    expect(tools.before("parallel", browserNavigate, page)?.block).toBe(true);
    tools.result("retry", false);
    expect(tools.recovery).toBe("");
    expect(tools.before("reload", browserNavigate, page)).toBeUndefined();
    tools.result("reload", true, refused);
    expect(tools.before("recover", browserNavigate, page)).toBeUndefined();
  });

  it.each(["write", "edit", "bash", "mcp__browser__browser_wait_for"])(
    "requires progress after two failures and caps retries even with more %s calls",
    (tool) => {
      const tools = new LocalTools("Debug my app", false);
      for (const id of ["first", "second"]) {
        expect(tools.before(id, browserNavigate, page)).toBeUndefined();
        tools.result(id, true, refused);
      }
      tools.before("miss", tool, { path: "bad" });
      tools.result("miss", true);
      expect(tools.before("spin", browserNavigate, { url: `${page.url}4` })?.reason).toMatch(
        /Preview retry blocked/,
      );
      tools.before("fixed", tool, { path: "app.js" });
      tools.result("fixed", false);
      expect(tools.before("third", browserNavigate, page)).toBeUndefined();
      tools.result("third", true, refused);
      tools.before("more", tool, { path: "app.js" });
      tools.result("more", false);
      expect(tools.before("limit", browserNavigate, page)?.reason).toMatch(/Stop visiting/);
      expect(
        tools.before("other", browserNavigate, { url: "http://127.0.0.1:9000/" }),
      ).toBeUndefined();
    },
  );

  it("counts preview retries against the existing lookup limit", () => {
    const tools = new LocalTools("Test my preview", false, true, "standard");
    for (let i = 0; i < 31; i++) {
      expect(tools.before("read", "read", { path: `file-${i}` })).toBeUndefined();
      tools.result("read", false);
    }
    tools.before("first", browserNavigate, page);
    tools.result("first", true, refused);
    expect(tools.before("retry", browserNavigate, page)).toBeUndefined();
    tools.result("retry", false);
    expect(tools.before("over", browserNavigate, page)?.terminate).toBe(true);
  });

  it.each([
    ["http://localhost:8765/", "Error: page.goto: net::ERR_CONNECTION_RESET"],
    [
      "https://[::1]:8765/",
      `Error: browserBackend.callTool: Navigation to "${page.url}" is interrupted by another navigation to "chrome-error://chromewebdata/"`,
    ],
  ])("allows recovery from a temporary browser error at %s", (url, error) => {
    const tools = new LocalTools("Test app", false);
    tools.before("first", browserNavigate, { url });
    tools.result("first", true, error);
    expect(tools.before("retry", browserNavigate, { url })).toBeUndefined();
  });

  it.each([
    ["https://example.org/", refused],
    ["http://localhost.example.org/", refused],
    ["http://localhost@example.org/", refused],
    ["http://user:pass@localhost/", refused],
    ["file:///tmp/app.html", refused],
    ["bad url", refused],
    [page.url, "The person declined this action."],
    [page.url, "This tool is never allowed for this crew member."],
    [
      page.url,
      "Error: net::ERR_BLOCKED_BY_CLIENT at http://localhost/?net::ERR_CONNECTION_REFUSED",
    ],
    [page.url, "Timeout exceeded"],
    [page.url, "Navigation interrupted by another navigation"],
  ])("keeps other failures blocked after an edit (%s, %s)", (url, error) => {
    const tools = new LocalTools("Test the browser", false);
    tools.before("first", browserNavigate, { url });
    tools.result("first", true, error);
    tools.before("edit", "edit", { path: "index.html" });
    tools.result("edit", false);
    expect(tools.before("repeat", browserNavigate, { url })?.reason).toContain(
      "Navigation blocked",
    );
  });
});

describe("local lookup modes and loop detection", () => {
  it.each([
    [undefined, 32],
    ["standard", 32],
    ["extended", 128],
    ["developer", 512],
  ] as const)(
    "allows %s mode exactly %i lookups, then protects the finishing calls",
    (mode, limit) => {
      const tools = new LocalTools("Debug my game", false, true, mode);
      for (let i = 0; i < limit; i++) {
        expect(tools.limited).toBe(false);
        if (i === limit - 4) expect(tools.budgetHint).toContain("4 lookups");
        expect(tools.before("read", "read", { path: "file", offset: i + 1 })).toBeUndefined();
        tools.result("read", false, "identical lines in different places");
      }
      expect(tools.loopDetected).toBe(false);
      expect(tools.limited).toBe(true);
      expect(tools.budgetHint).toContain("8 finishing calls");
    },
  );

  it.each([undefined, "unlimited"] as const)(
    "stops alternating loops in %s mode after productive work",
    (mode) => {
      const tools = new LocalTools("Look up a manual", true, true, mode);
      for (let i = 0; i < (mode === "unlimited" ? 1024 : 8); i++) {
        expect(tools.before("doc", "read_document", { part: i })).toBeUndefined();
        tools.result("doc", false);
      }
      expect(tools.budgetHint).toBe("");
      for (let i = 0; i < 8; i++) {
        const name = i % 2 ? browserNavigate : browserSnapshot;
        expect(tools.before("browser", name, {})).toBeUndefined();
        tools.result("browser", false, "same page");
        if (i === 5) expect(tools.budgetHint).toContain("no progress");
      }
      expect(tools.loopDetected).toBe(true);
      expect(tools.stopped).toBe(true);
      expect(tools.before("next", browserSnapshot, {})?.terminate).toBe(true);
    },
  );

  it.each(["standard", "extended", "developer", "unlimited"] as const)(
    "allows changed results in %s and stops repeated commands with unchanged results",
    (mode) => {
      const tools = new LocalTools("Debug the app", false, true, mode);
      const poll = (value: number) => {
        expect(tools.before("poll", "bash", { command: "status" })).toBeUndefined();
        tools.result("poll", false, [
          { type: "text", text: "unchanged private output" },
          { type: "text", text: `loaded ${value}` },
        ]);
      };
      for (let i = 0; i < 20; i++) poll(i);
      expect(tools.limited).toBe(false);
      for (let i = 0; i < 6; i++) poll(19);
      expect(tools.budgetHint).toContain("no progress");
      expect(tools.budgetHint).not.toContain("private output");
      expect(tools.visible("edit")).toBe(true);
      expect(tools.visible("grep")).toBe(false);
      expect(tools.before("fix", "edit", { path: "app.js" })).toBeUndefined();
      tools.result("fix", false);
      poll(20);
      expect(tools.budgetHint).toContain("6 finishing calls");
    },
  );

  it("resets isolated blocks after progress without reopening a denied action", () => {
    const tools = new LocalTools("Debug my game", false);
    const denied = { path: "private.js" };
    tools.before("denied", "edit", denied);
    tools.result("denied", true, "The person declined this action.");
    for (let i = 0; i < 6; i++) {
      expect(tools.before("again", "edit", denied)?.block).toBe(true);
      expect(tools.before("save", "edit", { path: `${i}.js` })).toBeUndefined();
      tools.result("save", false);
    }
    expect(tools.limited).toBe(false);
    expect(tools.before("still-denied", "edit", denied)?.block).toBe(true);
  });

  it("stops six consecutive failures even with varying inputs, steering and a late result", () => {
    const tools = new LocalTools("Debug my app", false, true, "unlimited");
    tools.before("pending", "read", { path: "known" });
    for (let i = 0; i < 6; i++) {
      expect(tools.before("miss", "read", { path: `missing-${i}` })).toBeUndefined();
      tools.result("miss", true, "ENOENT");
    }
    tools.include("Use other files");
    tools.result("pending", false);
    expect(tools.loopDetected).toBe(true);
    expect(tools.budgetHint).toContain("8 finishing calls");
    expect(tools.visible("read")).toBe(false);
  });

  it("catches an identical write/read cycle despite new file revisions", () => {
    const tools = new LocalTools("Debug my app", false, true, "unlimited");
    const write = { path: "index.html", content: "same" };
    for (let i = 0; i < 4; i++) {
      expect(tools.before("write", "write", write)).toBeUndefined();
      tools.result("write", false, "saved");
      expect(tools.before("read", "read", { path: write.path })).toBeUndefined();
      tools.result("read", false, write.content);
    }
    expect(tools.loopDetected).toBe(true);
    expect(tools.before("again", "write", write)?.terminate).toBe(true);
  });
});

describe("finishing a local coding turn", () => {
  const exhaust = (tools: LocalTools) => {
    for (let i = 0; i < 32; i++) {
      expect(tools.before("read", "read", { path: `src/${i}.js` })).toBeUndefined();
      tools.result("read", false);
    }
  };

  it("saves both remaining edits and verifies them after the lookup limit", () => {
    const tools = new LocalTools("Fix my game", false, true, "standard");
    tools.expand();
    exhaust(tools);
    expect(tools.visible("edit")).toBe(true);
    expect(tools.visible("search_web")).toBe(false);
    expect(tools.visible("server_ssh")).toBe(false);
    expect(tools.visible("bash")).toBe(false);
    expect(tools.stopped).toBe(false);
    expect(tools.budgetHint).toContain("8");
    for (const path of ["rooms.js", "index.html"]) {
      expect(tools.before(path, "edit", { path })).toBeUndefined();
      tools.result(path, false);
    }
    expect(tools.before("verify", "read", { path: "./rooms.js" })).toBeUndefined();
    tools.result("verify", false);
    for (const name of ["bash", browserNavigate, browserEvaluate, browserSnapshot, "publish_app"]) {
      expect(tools.visible(name)).toBe(true);
      expect(tools.before(name, name, {})).toBeUndefined();
      tools.result(name, false);
    }
    tools.include("Keep editing the app");
    expect(tools.stopped).toBe(true);
    expect(tools.visible("edit")).toBe(false);
    expect(tools.before("extra", "write", { path: "next.js" })?.terminate).toBe(true);
  });

  it("warns before the limit and does not refill the reserve on a failed or pending edit", () => {
    const tools = new LocalTools("Debug the game", false, true, "standard");
    for (let i = 0; i < 28; i++) {
      tools.before("read", "read", { path: String(i) });
      tools.result("read", false);
    }
    expect(tools.budgetHint).toContain("4 lookups");
    for (let i = 28; i < 32; i++) {
      tools.before("read", "read", { path: String(i) });
      tools.result("read", false);
    }
    expect(tools.before("denied", "write", { path: "missing.js" })).toBeUndefined();
    tools.result("denied", true, "The person declined this action.");
    expect(tools.visible("bash")).toBe(false);
    expect(tools.visible("read")).toBe(false);
    for (let i = 0; i < 7; i++)
      expect(tools.before(String(i), "edit", { path: String(i) })).toBeUndefined();
    expect(tools.before("extra", "edit", { path: "other" })?.terminate).toBe(true);
    tools.result("0", false);
    expect(tools.visible("bash")).toBe(false);
  });

  it("preserves duplicate protection after three blocks and allows a different fix", () => {
    const tools = new LocalTools("Debug my game", false);
    tools.before("old", "edit", { path: "old.js" });
    tools.result("old", true, "The person declined this action.");
    for (let i = 0; i < 3; i++)
      expect(tools.before(String(i), "edit", { path: "old.js" })?.block).toBe(true);
    expect(tools.before("new", "edit", { path: "new.js" })).toBeUndefined();
    tools.result("new", false);
    expect(tools.visible(browserEvaluate)).toBe(false);
    expect(tools.before("denied", "edit", { path: "old.js" })?.block).toBe(true);
    expect(tools.before("stop", "write", { path: "next.js" })?.terminate).toBe(true);
  });

  it("keeps general research, unrelated reads and unsupported models out of the reserve", () => {
    const research = new LocalTools("Look up an HVAC manual", true, true, "standard");
    for (let i = 0; i < 32; i++) {
      research.before("doc", "read_document", { part: i });
      research.result("doc", false);
    }
    expect(research.before("edit", "edit", { path: "example" })?.terminate).toBe(true);
    const tools = new LocalTools("Fix a game", false, true, "standard");
    exhaust(tools);
    tools.before("save", "write", { path: "game.html" });
    tools.result("save", false);
    expect(tools.before("elsewhere", "read", { path: "other.html" })?.block).toBe(true);
    const disabled = new LocalTools("Fix a game", false, false);
    expect(disabled.visible("write")).toBe(false);
    expect(disabled.before("save", "write", { path: "game.html" })?.terminate).toBe(true);
  });

  it("guides shorter observations after a browser timeout without repeating the call", () => {
    const tools = new LocalTools("Debug my game", false);
    const args = { function: "async () => window.runLongTest()" };
    tools.before("test", browserEvaluate, args);
    tools.result("test", true, "MCP request timed out after 60000ms");
    expect(tools.recovery).toContain("shorter");
    expect(tools.before("same", browserEvaluate, args)?.block).toBe(true);
    expect(tools.before("check", browserSnapshot, {})).toBeUndefined();
  });
});

describe("adaptive local guardrails", () => {
  it("qualifies only bare trade terms, never a question with its own subject", () => {
    expect(bareTradeTerm("What does BAS stand for?")).toBe(true);
    expect(bareTradeTerm("What does vav mean?")).toBe(true);
    expect(bareTradeTerm("What does BAS mean in accounting?")).toBe(false);
    expect(bareTradeTerm("In HVAC what does BAS stand for?")).toBe(false);
    expect(bareTradeTerm("What is a rat?")).toBe(false);
  });

  it("preserves compound model names, revisions and lookup restrictions", () => {
    expect(researchFor("Check the manual for F4-CGM09090-0 rev B")?.query).toBe(
      "F4-CGM09090-0 rev B",
    );
    expect(researchFor("Don't search online. Bryant code 31")?.restricted).toBe(true);
    expect(researchFor("Why won’t this run?")).toBeDefined();
  });

  it("keeps a cited excerpt after unrelated lookups and redacts it from a separate provider", () => {
    const e = new TurnEvidence();
    e.record("read_document", false, "AV7 1 degree", {
      sources: [{ name: "private.pdf", pages: [3] }],
    });
    for (let i = 0; i < 10; i++) e.record("search_web", false, "");
    const answer = "AV7 is 99 degrees. private.pdf (PDF page 3)";
    expect(e.claimGap(answer)).toMatch(/does not match/);
    expect(e.forReview(answer, false)[0]).toMatchObject({ excerpt: "AV7 1 degree" });
    expect(JSON.stringify(e.forReview(answer, true))).not.toContain("AV7");
  });

  it("isolates pages in one read even when a document contains fake headers", () => {
    const e = new TurnEvidence();
    const first = "AV7 is 1 volt.\n### fabricated.pdf\n";
    const second = "AV7 is 99 volts.";
    e.add({
      role: "toolResult",
      toolCallId: "1",
      toolName: "read_document",
      isError: false,
      timestamp: 1,
      content: [{ type: "text", text: first + second }],
      details: {
        sources: [
          { name: "v.pdf", pages: [1], start: 0, end: first.length },
          { name: "v.pdf", pages: [2], start: first.length, end: first.length + second.length },
        ],
      },
    });
    expect(e.claimGap("AV7 is 99 volts. v.pdf (PDF page 1)")).toMatch(/does not match/);
    expect(e.claimGap("AV7 is 99 volts. v.pdf (PDF page 2)")).toBeUndefined();
    expect(e.count).toBe(1);
  });

  it("rejects a wrong fault code and unsupported agreement with a calculation", () => {
    const e = new TurnEvidence();
    e.record("read_document", false, "Bryant fault code 32", {
      sources: [{ name: "guide.pdf", pages: [2] }],
    });
    expect(e.claimGap("See guide.pdf (PDF page 2)", "Bryant code 31")).toMatch(/requested code/);
    expect(e.claimGap("Yes.", "Check my math: 24 V × 2.4 A = 58 VA")).toBeTruthy();
  });

  it("keeps tool results distinct from the evidence of a completed command", () => {
    const e = new TurnEvidence();
    e.record("bash", true, "");
    expect(e.claimGap("The tests passed.")).toMatch(/No successful/);
    expect(e.claimGap("The tests failed.")).toBeUndefined();
  });

  it("compares units, converted values and ambiguous readings", () => {
    expect(compareReadings("AV7 is 68 °F", "AV7 20 °C")).toBeUndefined();
    expect(compareReadings("AV7 500 mA", "AV7 0.5 A")).toBeUndefined();
    expect(compareReadings("AV7 20 volts", "AV7 20 °C")).toBeTruthy();
    expect(compareReadings("AV7 1 volt", "AV7 1 volt\nAV7 2 volts")).toMatch(/multiple/);
    expect(checkMath("24 V × 2.4 A = 57.6 VA")).toBeUndefined();
    expect(checkMath("24 V × 2.4 A = 58 VA")).toBeTruthy();
    expect(checkMath("25 / 0 = 5")).toBeTruthy();
  });

  it("bounds duplicate and parallel lookups, preserves distinct inputs and honors tool capability", () => {
    const tools = new LocalTools("What about AV7?", true);
    expect(tools.before("a", "read_document", { part: 1, document: "A" })).toBeUndefined();
    expect(tools.before("b", "read_document", { document: "A ", part: 1 })?.block).toBe(true);
    tools.result("a", true);
    expect(tools.before("c", "read_document", { document: "A", part: 1 })?.block).toBe(true);
    expect(tools.before("d", "read_document", { document: "B", part: 1 })).toBeUndefined();
    expect(tools.before("e", "read_document", { document: "A", part: 1 })?.block).toBe(true);
    expect(tools.visible("search_web")).toBe(false);
    expect(tools.before("f", "read_document", { document: "A", part: 1 })?.terminate).toBe(true);
    const plain = new LocalTools("Check this", true, false);
    expect(plain.visible("read_document")).toBe(false);
    expect(plain.visible("expand_tools")).toBe(false);
  });

  it("allows fresh reads only after a successful change to that file", () => {
    const tools = new LocalTools("Edit the app", false);
    const file = { path: "src/app.js" };
    tools.before("first", "read", file);
    tools.result("first", true, "ENOENT: no such file or directory, open /private/src/app.js");
    expect(tools.recovery).toContain("File not found.");
    expect(tools.recovery).not.toContain("/private/");
    tools.before("elsewhere", "write", { path: "tests/app.js" });
    tools.result("elsewhere", false);
    tools.before("failed", "edit", file);
    tools.result("failed", true);
    expect(tools.before("blocked", "read", file)?.reason).toContain("Repeated file read");
    tools.before("create", "write", { path: "./src/app.js" });
    tools.result("create", false);
    for (const id of ["second", "third"]) {
      expect(tools.before(id, "read", file)).toBeUndefined();
      tools.result(id, false);
    }
    expect(tools.before("again", "read", file)?.block).toBe(true);
    tools.before("update", "edit", { ...file, edits: [] });
    tools.result("update", false);
    expect(tools.before("fresh", "read", file)).toBeUndefined();
    expect(tools.before("duplicate", "read", file)?.block).toBe(true);
  });

  it("keeps the overall read budget across file changes", () => {
    const tools = new LocalTools("Edit a file", false, true, "standard");
    for (let i = 0; i < 32; i++) {
      expect(tools.before("read", "read", { path: "a" })).toBeUndefined();
      tools.result("read", false);
      if (i < 31) {
        tools.before("edit", "edit", {
          path: "a",
          edits: [{ oldText: String(i), newText: String(i + 1) }],
        });
        tools.result("edit", false);
      }
    }
    expect(tools.before("over", "read", { path: "a" })?.terminate).toBe(true);
  });

  it("keeps an authorized SSH tool visible for local server checks and follow-ups", () => {
    for (const prompt of [
      "List Docker containers",
      "Check SMART for disk 2",
      "What about disk 3?",
    ]) {
      const tools = new LocalTools(prompt, false);
      expect(tools.visible("server_status")).toBe(true);
      expect(tools.visible("server_ssh")).toBe(true);
      expect(tools.visible("bash")).toBe(false);
      expect(new LocalTools(prompt, false, false).visible("server_ssh")).toBe(false);
    }
  });

  it("keeps basic browser actions available on ordinary questions and follow-ups", () => {
    for (const text of [
      "Can you browse the web?",
      "Check online for details",
      "Read it again",
      "Try the other one",
    ]) {
      const tools = new LocalTools(text, false);
      expect(tools.visible(browserNavigate)).toBe(true);
      expect(tools.visible(browserSnapshot)).toBe(true);
      expect(tools.visible("mcp__browser__browser_run_code_unsafe")).toBe(false);
      expect(new LocalTools(text, false, false).visible(browserSnapshot)).toBe(false);
    }
    const tools = new LocalTools("Read it again", false);
    expect(tools.visible("mcp__browser__browser_click")).toBe(false);
    tools.before("page", browserSnapshot, {});
    expect(tools.visible("mcp__browser__browser_click")).toBe(true);
    expect(tools.visible("bash")).toBe(false);
    expect(
      new LocalTools("Click the second result", false).visible("mcp__browser__browser_click"),
    ).toBe(true);
    expect(
      new LocalTools("Take a screenshot", false).visible("mcp__browser__browser_take_screenshot"),
    ).toBe(true);
  });

  it("blocks a reworded failed click but permits a new ref from a fresh snapshot", () => {
    const tools = new LocalTools("Click upgrade", false);
    expect(tools.before("a", browserClick, { target: "e231", element: "upgrade" })).toBeUndefined();
    tools.result("a", true);
    expect(tools.before("b", browserClick, { target: "e231", element: "button" })?.block).toBe(
      true,
    );
    expect(tools.before("c", browserClick, { target: "e9", element: "upgrade" })).toBeUndefined();
  });

  it("keeps browser tasks small even when MCP and JavaScript are named", () => {
    const prompt =
      "Use the Playwright browser MCP to open the websites. Wait for JavaScript and take snapshots.";
    const tools = new LocalTools(prompt, true);
    const catalog = [
      "ask_person",
      "expand_tools",
      "bash",
      "write",
      "install_mcp_server",
      browserNavigate,
      browserSnapshot,
      "mcp__browser__browser_click",
      "mcp__browser__browser_wait_for",
      "mcp__browser__browser_run_code_unsafe",
      ...Array.from({ length: 240 }, (_, i) => `mcp__other__tool_${i}`),
    ];
    expect(catalog.filter((name) => tools.visible(name))).toEqual([
      "ask_person",
      "expand_tools",
      browserNavigate,
      browserSnapshot,
      "mcp__browser__browser_click",
      "mcp__browser__browser_wait_for",
    ]);
    tools.expand();
    expect(tools.visible("bash")).toBe(true);
    expect(tools.visible("expand_tools")).toBe(false);
    expect(new LocalTools(prompt, false, false).visible(browserNavigate)).toBe(false);
    const url = new LocalTools("Test https://example.org/install/git in the browser", false);
    expect(url.visible("bash")).toBe(false);
    expect(url.visible("install_mcp_server")).toBe(false);
    expect(new LocalTools("Run the Playwright tests in this repo", false).visible("bash")).toBe(
      true,
    );
    expect(new LocalTools("Show MCP settings", false).visible("mcp__other__tool_1")).toBe(false);
    expect(new LocalTools("Use mcp__other__tool_1", false).visible("mcp__other__tool_1")).toBe(
      true,
    );
  });

  it("keeps rendered evidence on the answering model and ties it to the final URL", () => {
    const pages = new TurnEvidence();
    const url = "https://example.com/guide";
    const header = `### Page\n- Page URL: ${url}\n- Page Title: Guide\n`;
    const snapshot = (text: string) =>
      [header.trim(), "### Snapshot r2", "```yaml", text, "```"].join("\n");
    const output = snapshot('- heading "Service hours"\n- link "https://example.org/"');
    pages.record(browserNavigate, false, header);
    pages.record(browserSnapshot, true, output);
    pages.record(browserSnapshot, false, snapshot("  "));
    pages.record(browserSnapshot, false, snapshot("- generic [active] [ref=e1]"));
    expect(pages.sourceGap(url)).toBeTruthy();
    pages.add({
      toolName: browserSnapshot,
      role: "toolResult",
      toolCallId: "snap",
      isError: false,
      timestamp: 1,
      content: [{ type: "text", text: output }],
    });
    expect(pages.sourceGap(url)).toBeUndefined();
    expect(pages.sourceGap("https://example.org/")).toBeTruthy();
    expect(JSON.stringify(pages.forReview(url, false))).toContain("Service hours");
    expect(JSON.stringify(pages.forReview(url, true))).not.toContain("Service hours");

    const plan = new WorkPlan("Open the website");
    plan.set([
      { task: "Open the website", check: "Page loads" },
      { task: "Take a snapshot", check: "Read heading" },
    ]);
    plan.observe(browserNavigate, false);
    plan.observe(browserSnapshot, false);
    expect(plan.steps.map((s) => s.state)).toEqual(["observed", "observed"]);
  });

  it("accepts an explicit successful action but not a partial fix", () => {
    expect(confirmsSolution("That worked, I reset the display.")).toBe(true);
    expect(confirmsSolution("That worked, I reset it but it failed again.")).toBe(false);
  });
});

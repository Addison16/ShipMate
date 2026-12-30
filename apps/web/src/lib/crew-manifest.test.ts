import { describe, expect, it } from "vitest";
import {
  applyManifestForm,
  cleanList,
  effectiveEngine,
  engineFor,
  engineName,
  hasToolGroup,
  otherCliTools,
  readManifestForm,
  setToolGroup,
  switchEngine,
} from "./crew-manifest.js";

const CAPTAIN = `# The coordinator
name: Captain
role: coordinator of the crew
model: anthropic/claude-sonnet-5-5
tools: [read, write, edit, bash, web_fetch]
mcp: [memory, time] # bundled
skills: []
approval: ask
visibility: shared
captain: true
`;

function form(yaml: string) {
  const r = readManifestForm(yaml);
  if (!r.ok) throw new Error(r.error);
  return r.form;
}

describe("readManifestForm", () => {
  it("fills in defaults", () => {
    const f = form("name: A\nrole: r\nmodel: faux/m\n");
    expect(f).toMatchObject({
      backend: "opencode",
      cliPermissionMode: "dontAsk",
      tools: [],
      approval: "ask",
      neverFor: [],
      monthlyCapUsd: null,
      visibility: "shared",
      captain: false,
      avatar: "",
    });
  });

  it("reads never-for approvals and cli settings", () => {
    const f = form(
      "name: A\nrole: r\nmodel: faux/m\nbackend: claude-code-cli\ncli:\n  model: opus\n  allowedTools: [Read]\n  permissionMode: plan\napproval:\n  never-for: [bash]\n",
    );
    expect(f.approval).toBe("never-for");
    expect(f.neverFor).toEqual(["bash"]);
    expect(f.cliModel).toBe("opus");
    expect(f.cliAllowedTools).toEqual(["Read"]);
    expect(f.cliPermissionMode).toBe("plan");
  });

  it("explains invalid files", () => {
    const bad = readManifestForm("name: A\nrole: r\nmodel: nope\n");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("model");
    expect(readManifestForm("name: [").ok).toBe(false);
  });
});

describe("applyManifestForm", () => {
  it("returns the file unchanged when nothing changed", () => {
    expect(applyManifestForm(CAPTAIN, form(CAPTAIN))).toBe(CAPTAIN);
  });

  it("keeps comments, order and unknown tools while changing one field", () => {
    const next = applyManifestForm(CAPTAIN, { ...form(CAPTAIN), mcp: ["memory"] });
    expect(next).toContain("# The coordinator");
    expect(next).toMatch(/^mcp: \[ ?memory ?\]/m);
    expect(next.indexOf("mcp:")).toBeLessThan(next.indexOf("skills:"));
    expect(form(next).tools).toEqual(["read", "write", "edit", "bash", "web_fetch"]);
  });

  it("writes cli settings, never-for approvals and caps, then reads them back", () => {
    const f = {
      ...form(CAPTAIN),
      backend: "claude-code-cli" as const,
      cliModel: "sonnet",
      cliAllowedTools: ["Read", "Bash(git *)"],
      cliPermissionMode: "acceptEdits" as const,
      approval: "never-for" as const,
      neverFor: ["bash"],
      allow: ["read"],
      monthlyCapUsd: 12.5,
      visibility: "private" as const,
      avatar: "anchor.png",
    };
    const next = applyManifestForm(CAPTAIN, f);
    expect(form(next)).toEqual(f);
  });

  it("removes optional fields that are cleared", () => {
    const withCli = applyManifestForm(CAPTAIN, { ...form(CAPTAIN), cliModel: "opus", avatar: "a" });
    const cleared = applyManifestForm(withCli, { ...form(withCli), cliModel: "", avatar: "" });
    expect(cleared).not.toContain("avatar");
    expect(cleared).not.toContain("opus");
  });

  it("drops an old Claude Code model when a new model is picked", () => {
    const withCli = applyManifestForm(CAPTAIN, { ...form(CAPTAIN), cliModel: "sonnet" });
    const picked = applyManifestForm(withCli, { ...form(withCli), model: "claude-code/opus" });
    expect(picked).toContain("model: claude-code/opus");
    expect(picked).not.toContain("sonnet");
  });
});

describe("cleanList", () => {
  it("trims and drops blanks and duplicates", () => {
    expect(cleanList([" a", "", "b", "a "])).toEqual(["a", "b"]);
  });
});

describe("Claude Code tool groups", () => {
  it("ticks and unticks groups, keeping other rules", () => {
    const allowed = ["Bash(npm test)", "Edit(./**)"];
    expect(hasToolGroup(allowed, ["Edit(./**)"])).toBe(true);
    expect(hasToolGroup(allowed, ["Bash"])).toBe(false);
    expect(setToolGroup(allowed, ["Bash"], true)).toEqual(["Bash(npm test)", "Edit(./**)", "Bash"]);
    expect(setToolGroup(allowed, ["Edit(./**)"], false)).toEqual(["Bash(npm test)"]);
    expect(otherCliTools(allowed)).toEqual(["Bash(npm test)"]);
  });
});

describe("helper agents and engine", () => {
  it("reads and writes helpers", () => {
    const yaml = "name: A\nrole: r\nmodel: faux/m\n";
    expect(form(yaml).helpers).toBe(false);
    const out = applyManifestForm(yaml, { ...form(yaml), helpers: true });
    expect(out).toContain("helpers: true");
    expect(form(out).helpers).toBe(true);
  });

  it("sets and clears the model for photos", () => {
    const yaml = "name: A\nrole: r\nmodel: local/strata\n";
    expect(form(yaml).visionModel).toBe("");
    const out = applyManifestForm(yaml, { ...form(yaml), visionModel: "openrouter/x/y" });
    expect(out).toContain("visionModel: openrouter/x/y");
    expect(applyManifestForm(out, { ...form(out), visionModel: "" })).not.toContain("visionModel");
  });

  it("sets, orders and clears backup models", () => {
    const yaml = "name: A\nrole: r\nmodel: claude-code/opus\nbackend: claude-code-cli\n";
    expect(form(yaml).backupModels).toEqual([]);
    const out = applyManifestForm(yaml, {
      ...form(yaml),
      backupModels: ["codex/gpt-6.2-sol", "openrouter/x/y"],
    });
    expect(out).toContain("backupModels: [codex/gpt-6.2-sol, openrouter/x/y]");
    expect(form(out).backupModels).toEqual(["codex/gpt-6.2-sol", "openrouter/x/y"]);
    expect(applyManifestForm(out, { ...form(out), backupModels: [] })).not.toContain("backup");
  });

  it("switches engines without leaving a model the engine cannot run", () => {
    const opencode = form("name: A\nrole: r\nmodel: faux/m\n");
    expect(switchEngine(opencode, "opencode")).toEqual({});
    expect(switchEngine(opencode, "claude-code-cli")).toEqual({ backend: "claude-code-cli" });
    const cli = form("name: A\nrole: r\nmodel: claude-code/opus\nbackend: claude-code-cli\n");
    expect(switchEngine(cli, "opencode")).toEqual({ backend: "opencode", model: "default" });
    const cliOnDefault = form("name: A\nrole: r\nmodel: default\nbackend: claude-code-cli\n");
    expect(switchEngine(cliOnDefault, "opencode")).toEqual({ backend: "opencode" });
  });

  it("moves to and from Codex, and picks the engine from the model", () => {
    const opencode = form("name: A\nrole: r\nmodel: default\n");
    expect(switchEngine(opencode, "codex-cli")).toEqual({ backend: "codex-cli" });
    const codex = form("name: A\nrole: r\nmodel: codex/gpt-6.1-sol\nbackend: codex-cli\n");
    expect(codex.codexSandbox).toBe("read-only");
    expect(switchEngine(codex, "opencode")).toEqual({ backend: "opencode", model: "default" });
    expect(engineFor("codex/gpt-6.1-sol")).toBe("codex-cli");
    expect(engineFor("claude-code/opus")).toBe("claude-code-cli");
    expect(engineFor("chatgpt/gpt-6.1-sol")).toBe("opencode");
  });

  it("runs crew on the crew default's CLI when the default is a subscription model", () => {
    const onDefault = { backend: "opencode" as const, model: "default" };
    expect(effectiveEngine(onDefault, "claude-code/sonnet")).toBe("claude-code-cli");
    expect(effectiveEngine(onDefault, "codex/gpt-6.1-sol")).toBe("codex-cli");
    expect(effectiveEngine(onDefault, "chatgpt/gpt-6.1-sol")).toBe("opencode");
    expect(
      effectiveEngine({ backend: "opencode", model: "chatgpt/gpt-6.1-sol" }, "claude-code/sonnet"),
    ).toBe("opencode");
    expect(engineName("claude-code-cli")).toBe("Claude Code");
  });

  it("writes Codex's sandbox into crew.yaml", () => {
    const yaml = "name: A\nrole: r\nmodel: codex/gpt-6.1-sol\nbackend: codex-cli\n";
    const out = applyManifestForm(yaml, { ...form(yaml), codexSandbox: "workspace-write" });
    expect(out).toContain("codex:\n  sandbox: workspace-write");
    expect(form(out).codexSandbox).toBe("workspace-write");
  });

  it("moves to and from Cursor, and writes its mode into crew.yaml", () => {
    const opencode = form("name: A\nrole: r\nmodel: default\n");
    expect(switchEngine(opencode, "cursor-cli")).toEqual({ backend: "cursor-cli" });
    const yaml = "name: A\nrole: r\nmodel: cursor/composer-2.5\nbackend: cursor-cli\n";
    const cursor = form(yaml);
    expect(cursor.cursorMode).toBe("read-only");
    expect(switchEngine(cursor, "opencode")).toEqual({ backend: "opencode", model: "default" });
    expect(switchEngine(cursor, "codex-cli")).toEqual({ backend: "codex-cli" });
    expect(engineFor("cursor/composer-2.5")).toBe("cursor-cli");
    const out = applyManifestForm(yaml, { ...cursor, cursorMode: "edit" });
    expect(out).toContain("cursor:\n  mode: edit");
    expect(form(out).cursorMode).toBe("edit");
  });

  it("moves to and from Gemini CLI, and writes its mode into crew.yaml", () => {
    const opencode = form("name: A\nrole: r\nmodel: default\n");
    expect(switchEngine(opencode, "gemini-cli")).toEqual({ backend: "gemini-cli" });
    const yaml = "name: A\nrole: r\nmodel: gemini-cli/flash\nbackend: gemini-cli\n";
    const gemini = form(yaml);
    expect(gemini.geminiMode).toBe("read-only");
    expect(switchEngine(gemini, "opencode")).toEqual({ backend: "opencode", model: "default" });
    expect(engineFor("gemini-cli/flash")).toBe("gemini-cli");
    // opencode's own Google provider stays on opencode.
    expect(engineFor("google/gemini-2.5-flash")).toBe("opencode");
    const out = applyManifestForm(yaml, { ...gemini, geminiMode: "anything" });
    expect(out).toContain("gemini:\n  mode: anything");
    expect(form(out).geminiMode).toBe("anything");
  });
});

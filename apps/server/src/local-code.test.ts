import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AssistantMessage,
  type Context,
  fauxProvider,
  fauxToolCall,
  fauxAssistantMessage as reply,
} from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { codeProblem, functionCompletion } from "./local-code.js";
import { effortFor, LocalTurn, parsePlan } from "./local-reasoning.js";

const fence = "```";
const block = (code: string, lang = "python") => [fence + lang, code, fence].join("\n");
const question =
  "Complete the Python function below.\n" +
  block('def double(n):\n    """Return twice the input."""\n    ...');
const good = block("def double(n):\n    return n * 2");
const bad = block("def double(n):\n    return n *");
const stub = block('def double(n):\n    """Double n."""\n    pass');

function task(request = question) {
  const task = functionCompletion(request);
  if (!task) throw Error("No function recognized");
  return task;
}

function setup(request: string, responses: AssistantMessage[] = [], thorough = false) {
  const model = fauxProvider({
    models: [{ id: "small", contextWindow: 16384, maxTokens: 4096 }],
  }).getModel();
  const controller = new AbortController();
  const reviewer = vi.fn(async () => model);
  const checkCap = vi.fn(async () => {});
  const calls: Context[] = [];
  const progress = vi.fn();
  const turn = new LocalTurn(request, effortFor(thorough ? "thorough" : "auto", request), {
    model,
    reviewer,
    checkCap,
    progress,
    signal: controller.signal,
    record: vi.fn(),
    runtime: {
      completeSimple: async (_model, ctx) => {
        calls.push(ctx);
        return responses.shift() ?? reply("Unexpected call", { stopReason: "error" });
      },
    },
  });
  return { turn, reviewer, calls, controller, checkCap, progress };
}

afterEach(() => vi.unstubAllEnvs());

describe("local planning", () => {
  it("describes the validated shape without copyable values and drops failed guidance", async () => {
    const request = "Read the notes then summarize";
    const { turn, calls, progress } = setup(request, [reply("invalid")]);
    expect(turn.guide(await turn.plan())).toBe("");
    expect(turn.work.steps).toHaveLength(0);
    const prompt = calls[0]?.systemPrompt ?? "";
    expect(prompt).toContain("2 to 5");
    expect(prompt).toContain('"steps"');
    expect(prompt).not.toMatch(/"short action"|"observable result"|\{/);
    expect(progress).toHaveBeenLastCalledWith(
      "local_plan",
      expect.anything(),
      "end",
      false,
      undefined,
    );
  });
  it("accepts valid JSON while rejecting duplicates and placeholders", () => {
    const one = { task: "Read the notes", check: "All pages opened" };
    const two = { task: "Summarize", check: "Each page covered" };
    const plan = (other: typeof one) => block(JSON.stringify({ steps: [one, other] }), "json");
    expect(parsePlan(plan(two)).steps).toEqual([one, two]);
    expect(parsePlan(JSON.stringify([one, two])).steps).toEqual([one, two]);
    expect(() => parsePlan(JSON.stringify([one]))).toThrow();
    expect(() => parsePlan(plan({ ...two, check: "x".repeat(101) }))).toThrow();
    expect(() => parsePlan(plan({ ...two, task: "READ the notes." }))).toThrow();
    expect(() => parsePlan(plan({ ...two, check: "Observable result!" }))).toThrow();
    expect(() => parsePlan(plan({ ...two, task: "short action" }))).toThrow();
  });
});

describe("standalone functions", () => {
  it("does not route by question marks, keywords or word count inside a stub", async () => {
    const long = question.replace(
      "twice",
      `then run tests? verify? compare? ${"this ".repeat(310)}`,
    );
    expect(effortFor("auto", long)).toBe("direct");
    expect(effortFor("thorough", long)).toBe("review");
    expect(
      effortFor("auto", long, { equipment: "AC", facts: [], open: [], restricted: false }),
    ).toBe("review");
    const { turn, calls, reviewer } = setup(long);
    expect(turn.needsReview()).toBe(true);
    expect(turn.guide(await turn.plan())).toContain("signature");
    expect(await turn.review(good)).toBeUndefined();
    expect(turn.unresolved).toBe(false);
    expect(calls).toHaveLength(0);
    expect(reviewer).not.toHaveBeenCalled();
  });
  it("keeps additional requests, explicit review, source lookups and multiple functions out of the shortcut", () => {
    expect(effortFor("auto", `${question} \nThen test it.`)).toBe("plan");
    expect(effortFor("auto", `${question}\nVerify the result.`)).toBe("review");
    expect(effortFor("auto", `${question}\nCheck the manual.`)).toBe("review");
    expect(
      functionCompletion(question.replace("def double", "def other(): pass\ndef double")),
    ).toBeUndefined();
    expect(functionCompletion(`Explain this function.\n${good}`)).toBeUndefined();
    expect(setup(`${question}\nInclude examples.`).turn.guide("")).toBe("");
  });
  it("never runs imports, decorators, defaults or function bodies", async () => {
    const dir = mkdtempSync(join(tmpdir(), "shipmate-parser-"));
    try {
      const file = join(dir, "marker");
      const answer = block(
        "import pathlib\npathlib.Path(" +
          JSON.stringify(file) +
          ").touch()\n@unknown\ndef double(n=fail()):\n    raise ValueError",
      );
      expect(await codeProblem(task(), answer, new AbortController().signal)).toBeUndefined();
      expect(existsSync(file)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it.each([
    [bad, "syntax error"],
    [stub, "no implementation"],
    [block('def double(n):\n    """Double n."""'), "no implementation"],
    [block("def double(n): ..."), "no implementation"],
    [block("def wrong(n): return n"), "missing"],
    [good.slice(0, -3), "unfinished code block"],
  ])("rejects incomplete answers (%s)", async (answer, reason) => {
    expect(await codeProblem(task(), answer, new AbortController().signal)).toContain(reason);
  });
  it("checks simple constant returns against supplied Python examples without executing them", async () => {
    const signal = new AbortController().signal;
    for (const example of [">>> double(2)\n    4", "double(2) == 4", "double(2) => 4"]) {
      const q = task(question.replace("Return twice the input.", `\n    ${example}\n    `));
      expect(await codeProblem(q, block("def double(n): return 0"), signal)).toContain(
        "contradicting",
      );
      expect(await codeProblem(q, block("def double(n): return 4"), signal)).toBeUndefined();
    }
  });
  it("catches undefined Python names but respects supplied imports and comprehension scopes", async () => {
    const signal = new AbortController().signal;
    expect(await codeProblem(task(), block("def double(n): return value*2"), signal)).toContain(
      "undefined Python name",
    );
    const q = task(question.replace("def double", "from math import sqrt\ndef double"));
    expect(
      await codeProblem(q, block("def double(n): return [sqrt(k) for k in n]"), signal),
    ).toBeUndefined();
  });
  it("handles JavaScript and TypeScript without evaluating the generated program", async () => {
    const signal = new AbortController().signal;
    for (const lang of ["js", "typescript"]) {
      const t = task(`Implement the function.\n${block("function twice(x) {}", lang)}`);
      expect(
        await codeProblem(t, block("throw Error(); function twice(x) {return x+x}", lang), signal),
      ).toBeUndefined();
      expect(await codeProblem(t, block("function twice(x) {return x+", lang), signal)).toContain(
        "syntax check failed",
      );
    }
  });
  it("keeps a missing parser separate from a model mistake", async () => {
    vi.stubEnv("SHIPMATE_PYTHON", "missing-shipmate-test-python");
    const { turn, calls, reviewer } = setup(question);
    expect(await turn.review(good)).toContain("could not run");
    expect(turn.unresolved).toBe(true);
    expect(calls).toHaveLength(0);
    expect(reviewer).not.toHaveBeenCalled();
  });
  it("never reviews or retries an answer stopped at its output limit", async () => {
    const { turn, reviewer, calls } = setup(question, [reply("YES")], true);
    expect(await turn.review(bad, undefined, "length")).toBeUndefined();
    expect(turn.unresolved).toBe(true);
    expect(calls).toHaveLength(0);
    expect(reviewer).not.toHaveBeenCalled();
  });
  it("repairs locally once, then checks syntax before asking for a fresh verdict", async () => {
    const { turn, checkCap, reviewer, calls } = setup(question, [reply(good), reply("YES")]);
    expect(await turn.review(bad)).toBe(good);
    expect(JSON.stringify(calls[0])).toContain("Python syntax error");
    expect(JSON.stringify(calls[1])).toContain("return n * 2");
    expect(reviewer).not.toHaveBeenCalled();
    expect(checkCap).toHaveBeenCalledTimes(2);
    expect(calls.every((c) => !c.tools)).toBe(true);
    expect(await turn.review(good)).toBeUndefined();
    expect(calls).toHaveLength(2);
  });
  it("rejects a broken replacement even if the next reviewer response would be YES", async () => {
    const { turn, reviewer, calls } = setup(
      question,
      [reply("NO"), reply(stub), reply("YES")],
      true,
    );
    const result = await turn.review(good);
    expect(result).toContain("Unverified draft");
    expect(result).toContain(good);
    expect(result).not.toContain(stub);
    expect(turn.unresolved).toBe(true);
    expect(reviewer).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
  });
  it("keeps the original draft flagged if the usage cap blocks the recheck", async () => {
    const { turn, checkCap, calls } = setup(question, [reply(good), reply("YES")]);
    checkCap.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("cap"));
    const answer = await turn.review(bad);
    expect(answer).toContain("Unverified draft");
    expect(answer).toContain(bad);
    expect(answer).not.toContain(good);
    expect(calls).toHaveLength(1);
    expect(turn.unresolved).toBe(true);
  });

  it("requires evidence for a claimed test run even when planning failed", async () => {
    const { turn } = setup("Run the unit tests", [
      reply("invalid"),
      reply("YES"),
      reply("All tests passed."),
      reply("YES"),
    ]);
    expect(await turn.plan()).toBe("");
    turn.work.observe("read", false);
    turn.work.observe("bash", true);
    expect(turn.gap("No tests passed.")).toBeUndefined();
    expect(await turn.review("Tests passed.")).toContain("No successful command");
    expect(turn.unresolved).toBe(true);
    const executed = setup("Run the unit tests").turn;
    executed.work.observe("bash", false);
    expect(executed.gap("Tests passed.")).toBeUndefined();
  });

  it("will not run tool requests from a repair or retry after abort", async () => {
    const { turn, calls } = setup(question, [reply(fauxToolCall("bash", { command: "echo no" }))]);
    expect(await turn.review(stub)).toContain("Unverified draft");
    expect(calls).toHaveLength(1);
    const stopped = setup(question);
    stopped.controller.abort();
    expect(await stopped.turn.review(bad)).toBeUndefined();
    expect(stopped.calls).toHaveLength(0);
  });
});

describe("app repairs", () => {
  const game = (script: string) =>
    block(
      `<!doctype html><title>Tap</title><button>Tap</button><script>${script}</script>`,
      "html",
    );
  const original = game("const n=;");
  const request = "Make a game";
  it("does not spend another model call on a valid simple app or a clarification", async () => {
    for (const answer of [game("let n=0"), "Which controls should it use?"]) {
      const { turn, calls } = setup(request);
      expect(await turn.review(answer)).toBeUndefined();
      expect(calls).toHaveLength(0);
    }
  });
  it.each([
    "Here it is",
    game("let n=0").replace("Tap", "Other"),
    game("let ; = 2"),
    block("<html><title>Tap</title></html>", "html"),
  ])("keeps the original when a repair loses or breaks the game", async (badRepair) => {
    const { turn, calls } = setup(request, [reply(badRepair), reply("YES")]);
    const result = await turn.review(original);
    expect(result).toContain("Unverified draft");
    expect(result).toContain(original);
    expect(calls).toHaveLength(1);
    expect(turn.unresolved).toBe(true);
  });
  it("requires a fresh verdict, respects the cap and never runs tools from a repair", async () => {
    const refused = setup(request, [reply(game("let n=0")), reply("NO")]);
    expect(await refused.turn.review(original)).toContain("Unverified draft");
    expect(refused.reviewer).not.toHaveBeenCalled();
    const capped = setup(request);
    capped.checkCap.mockRejectedValue(new Error("cap"));
    expect(await capped.turn.review(original)).toContain("Unverified draft");
    expect(capped.calls).toHaveLength(0);
    const tool = setup(request, [reply(fauxToolCall("publish_app", { path: "game" }))]);
    expect(await tool.turn.review(original)).toContain("Unverified draft");
    expect(tool.calls).toHaveLength(1);
    expect(tool.calls[0]?.tools).toBeUndefined();
    expect(await tool.turn.review(original)).toBeUndefined();
  });
});

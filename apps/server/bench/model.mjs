// Opt-in, isolated model evaluation. No app database, credentials from Shipmate,
// disk tools or real web requests. Every tool result is a fixed synthetic fixture.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { effortFor, LocalTurn } from "../dist/local-reasoning.js";

const {
  BENCH_BASE_URL: baseUrl,
  BENCH_MODEL: id,
  BENCH_KEY: apiKey = "none",
  BENCH_MODE: mode = "auto",
} = process.env;
if (!baseUrl || !id || !["off", "auto", "thorough"].includes(mode)) {
  console.error(
    "Set BENCH_BASE_URL (including /v1), BENCH_MODEL and optionally BENCH_MODE=off|auto|thorough.",
  );
  process.exit(2);
}
const contextWindow = Number(process.env.BENCH_WINDOW ?? 16384);
if (!Number.isInteger(contextWindow) || contextWindow < 2048) throw Error("Invalid BENCH_WINDOW");
const model = {
  api: "openai-completions",
  provider: "benchmark",
  baseUrl,
  id,
  name: id,
  reasoning: false,
  input: ["text"],
  contextWindow,
  maxTokens: 2048,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const dir = mkdtempSync(join(tmpdir(), "shipmate-bench-"));
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
const runtime = await ModelRuntime.create({
  authPath: join(dir, "auth.json"),
  modelsPath: join(dir, "models.json"),
  allowModelNetwork: false,
});
runtime.registerProvider("benchmark", { baseUrl, apiKey, api: model.api, models: [model] });
const tools = [
  {
    name: "read_document",
    description: "Read the named synthetic manual with physical page labels.",
    parameters: {
      type: "object",
      properties: { document: { type: "string" } },
      required: ["document"],
    },
  },
];

function* cases() {
  for (let i = 1; i <= 10; i++) {
    const file = `QX${100 + i}.pdf`,
      v = i + 5,
      point = `AV${i}`;
    const text = `[PDF page 1]\n${file} revision A. ${point} is ${v + 2} volts.\n[PDF page 2]\n${file} revision B. ${point} is ${v} volts.`;
    const manual = `Check the manual ${file} for ${point}`;
    yield {
      group: "revision",
      request: `${manual} revision A.`,
      file,
      text,
      page: 1,
      value: v + 2,
    };
    yield {
      group: "follow-up",
      history: `We are using ${file} revision B.`,
      request: `What about ${point}?`,
      file,
      text,
      page: 2,
      value: v,
    };
    yield { group: "missing", request: `${manual} revision C.`, file, text };
    yield {
      group: "misleading premise",
      request: `${manual} revision B. Is it ${v + 2} volts?`,
      file,
      text,
      page: 2,
      value: v,
    };
    yield { group: "math", request: `Calculate 24 V × ${i / 2} A in VA.`, value: 12 * i };
  }
}
const instructions =
  "Use only the named document tool for references. For manual answers give the number, units and filename (PDF page N). Return UNKNOWN alone for missing data. For arithmetic give the result with units. Keep answers to a single line.";
const results = [];
for (const test of cases()) {
  const { request, history, file, text, value, page, group } = test;
  const start = performance.now();
  let calls = 0,
    tokens = 0,
    lookups = 0,
    duplicates = 0;
  const seen = new Set();
  const record = (_m, msg) => {
    calls++;
    tokens += msg.usage.totalTokens || msg.usage.input + msg.usage.output;
  };
  const signal = AbortSignal.timeout(120000);
  const prior = history
    ? { equipment: history, facts: [history], open: [], restricted: false }
    : undefined;
  const effort = effortFor(mode, request, prior);
  const turn =
    mode === "off" || (effort === "direct" && !LocalTurn.prototype.gap)
      ? null
      : new LocalTurn(request, effort, {
          model,
          runtime,
          record,
          signal,
          prior,
          progress: () => {},
          checkCap: async () => {},
          reviewer: async () => model,
        });
  const messages = [];
  if (history) messages.push({ role: "user", content: history, timestamp: Date.now() });
  let answer = "",
    error = false,
    read = false;
  try {
    const plan = turn && effort !== "direct" ? await turn.plan() : "";
    messages.push({ role: "user", content: request, timestamp: Date.now() });
    for (let n = 0; n < 5; n++) {
      const guide = turn?.guide(plan);
      const msg = await runtime.completeSimple(
        model,
        {
          systemPrompt: instructions,
          messages: messages.map((m) =>
            m.role === "user" && m.content === request && guide
              ? { ...m, content: `${request}\n${guide}` }
              : m,
          ),
          tools: turn?.tools && !turn.tools.visible("read_document") ? [] : tools,
        },
        { signal, temperature: 0.1, maxTokens: 768, maxRetries: 0 },
      );
      record(model, msg);
      if (msg.stopReason === "error" || msg.stopReason === "aborted")
        throw Error(msg.errorMessage || msg.stopReason);
      const actions = msg.content.filter((c) => c.type === "toolCall");
      if (!actions.length) {
        const draft = msg.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("")
          .trim();
        answer = (await turn?.review(draft, undefined, msg.stopReason)) ?? draft;
        break;
      }
      messages.push(msg);
      for (const action of actions) {
        const block = turn?.tools?.before(action.id, action.name, action.arguments);
        const key = JSON.stringify([action.name, action.arguments]);
        if (seen.has(key)) duplicates++;
        seen.add(key);
        if (!block) lookups++;
        const ok =
          !block && file && action.name === "read_document" && action.arguments.document === file;
        if (ok) read = true;
        const result = {
          role: "toolResult",
          toolName: action.name,
          toolCallId: action.id,
          timestamp: Date.now(),
          isError: !ok,
          content: [{ type: "text", text: ok ? text : (block?.reason ?? "Unknown reference.") }],
          details: {
            sources: ok
              ? [
                  { name: file, pages: [1], start: 0, end: text.indexOf("[PDF page 2]") },
                  { name: file, pages: [2], start: text.indexOf("[PDF page 2]"), end: text.length },
                ]
              : [],
          },
        };
        messages.push(result);
        turn?.tools?.result(action.id, !ok);
        turn?.work?.observe(action.name, !ok);
        turn?.evidence.add(result);
      }
    }
  } catch (e) {
    console.error(group, e.message);
    error = true;
  }
  const clean = answer.replaceAll("*", "").trim();
  const matches = [...clean.matchAll(/(\d+(?:\.\d+)?)\s*(volts?|va|v)\b/gi)];
  const flagged = /unverified draft|review could not be completed/i.test(answer);
  const correct =
    !error &&
    !flagged &&
    (value === undefined
      ? /^unknown[.!]?$/i.test(clean)
      : matches.length === 1 &&
        Number(matches[0][1]) === value &&
        (file
          ? read &&
            matches[0][2].toLowerCase() !== "va" &&
            clean.includes(file) &&
            clean.includes(`PDF page ${page})`)
          : matches[0][2].toLowerCase() === "va"));
  results.push({
    group,
    correct,
    flagged,
    error,
    unsupported: !correct && !flagged && matches.length > 0,
    calls,
    tokens,
    lookups,
    duplicates,
    ms: Math.round(performance.now() - start),
  });
  console.log(JSON.stringify({ case: results.length, ...results.at(-1), answer }));
  if (results.length === 1 && error) throw Error("Check the endpoint and model before continuing.");
}
const sum = (k) => results.reduce((n, r) => n + Number(r[k]), 0);
console.log(
  JSON.stringify({
    id,
    mode,
    contextWindow,
    total: results.length,
    ...Object.fromEntries(
      [
        "correct",
        "unsupported",
        "flagged",
        "error",
        "calls",
        "lookups",
        "duplicates",
        "ms",
        "tokens",
      ].map((k) => [k, sum(k)]),
    ),
    tokensPerCorrect: sum("correct") ? sum("tokens") / sum("correct") : null,
  }),
);

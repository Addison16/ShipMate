import {
  fauxAssistantMessage,
  fauxProvider,
  getCurrentTools,
  type Message,
  normalizeContext,
  Type,
} from "@earendil-works/pi-ai";
import { clampMaxTokensToContext } from "@earendil-works/pi-ai/api/simple-options";
import { type ContextWithSystemEvent, convertToLlm } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { describeLocalTools, fitLocalTools } from "./local-budget.js";

const model = fauxProvider({
  models: [{ id: "local", contextWindow: 16384, maxTokens: 4096 }],
}).getModel();
const tools = Array.from({ length: 52 }, (_, i) => ({
  name: i === 51 ? "search_documents" : `tool_${i}`,
  description: "a".repeat(435),
  parameters: Type.Object({ question: Type.String() }),
}));
const request: Message[] = [
  { role: "system", content: "x".repeat(20278), timestamp: 0, toolsAdded: tools },
  { role: "user", content: "What does BAS stand for?", timestamp: 1 },
];
const room = (messages: ContextWithSystemEvent["messages"]) =>
  clampMaxTokensToContext(
    model,
    normalizeContext({ messages: convertToLlm(messages) }),
    model.maxTokens,
  );

describe("local request budget", () => {
  it("describes only tools still in the request, without changing the saved prompt", () => {
    const nav = "mcp__browser__browser_navigate";
    const original =
      "<tools>bash: run a shell command. read: read a file in the workspace.</tools>";
    const messages: Message[] = [
      {
        role: "system",
        content: "",
        timestamp: 0,
        sections: { tools: original },
        toolsAdded: [nav, "bash"].map((name) => ({
          name,
          description: "test",
          parameters: Type.Object({}),
        })),
      },
      { role: "system", content: "", timestamp: 1, toolsRemoved: [{ name: "bash" }] },
    ];
    const sent = describeLocalTools(messages);
    expect(sent[0]).toMatchObject({ sections: { tools: expect.stringContaining(nav) } });
    expect(sent[0]).not.toMatchObject({ sections: { tools: expect.stringContaining("bash") } });
    expect(messages[0]).toMatchObject({ sections: { tools: original } });
  });

  it("keeps a short browser guide when a long tool list would hide it", () => {
    const nav = "mcp__browser__browser_navigate";
    const snap = "mcp__browser__browser_snapshot";
    const original = `<tools>${"x".repeat(225)}</tools>`;
    const prompt = (...names: string[]) => {
      const system = describeLocalTools([
        {
          role: "system",
          timestamp: 0,
          content: "",
          sections: { tools: original },
          toolsAdded: [
            ...tools,
            ...names.map((name) => ({ name, description: name, parameters: Type.Object({}) })),
          ],
        },
      ])[0];
      return system?.role === "system" ? (system.sections?.tools ?? "") : "";
    };
    const summary = prompt(nav, snap, "expand_tools");
    expect(summary).toContain("Browser");
    expect(summary).toContain(nav);
    expect(summary).toContain(snap);
    expect(summary).toContain("expand_tools");
    expect(summary.length).toBeLessThanOrEqual(original.length);
    expect(prompt("search_web", "read_web_page", "expand_tools")).not.toContain("Browser");
    expect(prompt(snap)).not.toContain(nav);
    expect(prompt(nav)).not.toContain(snap);
  });

  it("prioritizes the browser over unrelated tools when the whole set will not fit", () => {
    const base = request[0];
    if (base?.role !== "system") throw new Error("Expected system");
    const names = ["mcp__browser__browser_navigate", "mcp__browser__browser_snapshot"];
    const fitted = fitLocalTools(
      [
        {
          ...base,
          toolsAdded: [
            ...tools,
            ...names.map((name) => ({
              name,
              description: "a".repeat(435),
              parameters: Type.Object({}),
            })),
          ],
        },
        { role: "user", content: "Can you browse?", timestamp: 1 },
      ],
      model,
    );
    expect(getCurrentTools(fitted).map((t) => t.name)).toEqual(expect.arrayContaining(names));
    expect(room(fitted)).toBeGreaterThanOrEqual(1024);
  });

  it("prevents a one-token answer at 16K without changing history or tool schemas", () => {
    expect(room(request)).toBe(1);
    const fitted = fitLocalTools(request, model);
    expect(room(fitted)).toBeGreaterThanOrEqual(1024);
    expect(getCurrentTools(fitted)).toContainEqual(tools[51]);
    expect(fitted.at(-1)).toEqual(request.at(-1));
    expect(fitted[0]).toMatchObject({ content: "x".repeat(20278) });
    expect(getCurrentTools(request)).toHaveLength(52);
    const limited = { ...model, maxTokens: 256 };
    const reduced = fitLocalTools(request, limited);
    expect(
      clampMaxTokensToContext(
        limited,
        normalizeContext({ messages: convertToLlm(reduced) }),
        limited.maxTokens,
      ),
    ).toBe(256);
    expect(fitLocalTools(request, { ...model, contextWindow: 32768 })).toBe(request);
  });
  it("keeps write and publish tools in a small app request without adding permissions", () => {
    const base = request[0];
    if (base?.role !== "system") throw new Error("Expected system");
    const appTools = tools.map((tool, i) =>
      i < 50 ? tool : { ...tool, name: i === 50 ? "write" : "publish_app" },
    );
    const fitted = fitLocalTools(
      [
        { ...base, toolsAdded: appTools },
        { role: "user", content: "Make me a game", timestamp: 1 },
      ],
      model,
    );
    expect(room(fitted)).toBeGreaterThanOrEqual(1024);
    expect(getCurrentTools(fitted).map((t) => t.name)).toEqual(
      expect.arrayContaining(["write", "publish_app"]),
    );
    expect(getCurrentTools(fitted).map((t) => t.name)).not.toContain("bash");
  });
  it("prioritizes explicit tools, respects removals and does not carry old usage into a shorter projection", () => {
    const past = fauxAssistantMessage("ok", { timestamp: 2 });
    past.usage.totalTokens = 16000;
    const history: Message[] = [
      ...request,
      past,
      { role: "system", content: "", timestamp: 2, toolsRemoved: [{ name: "tool_0" }] },
      { role: "user", content: "Use tool_50", timestamp: 3 },
    ];
    const fitted = fitLocalTools(history, model);
    const names = getCurrentTools(fitted).map((t) => t.name);
    expect(names).toContain("tool_50");
    expect(names).not.toContain("tool_0");
    expect(room(fitted)).toBeGreaterThanOrEqual(1024);
    expect(past.usage.totalTokens).toBe(16000);
  });
});

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  normalizeContext,
  Type,
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { openCodeStream } from "./opencode.js";

const model = {
  ...fauxProvider({
    models: [{ id: "local", contextWindow: 1048576, maxTokens: 1048576 }],
  }).getModel(),
  baseUrl: "http://localhost:8000/v1",
};

function expanded(count: number) {
  const previous = fauxAssistantMessage(fauxToolCall("expand_tools", {}, { id: "more" }), {
    timestamp: 2,
  });
  Object.assign(previous.usage, { input: 7270, output: 224, totalTokens: 7494 });
  return normalizeContext({
    systemPrompt: "Guide ".repeat(2700),
    tools: Array.from({ length: count }, (_, i) => ({
      name: `tool_${i}`,
      description: "doc ".repeat(575),
      parameters: Type.Object({ query: Type.String() }),
    })),
    messages: [
      { role: "user", content: "Check the files", timestamp: 1 },
      previous,
      {
        role: "toolResult",
        toolName: "expand_tools",
        toolCallId: "more",
        isError: false,
        content: [{ type: "text", text: "Tools expanded" }],
        timestamp: 3,
      },
    ],
  });
}

function success() {
  const chunk = {
    choices: [{ index: 0, delta: { role: "assistant", content: "Done" }, finish_reason: "stop" }],
  };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

const refusal = (limit: number) =>
  Response.json(
    {
      error: {
        type: "invalid_request_error",
        message: `request exceeds the context window: Send a smaller max_tokens (at most ${limit} here)`,
      },
    },
    { status: 400 },
  );

describe("OpenCode local reply limits", () => {
  it("recounts 128 tools even when usage described only 12, preserving large replies and smaller caps", async () => {
    const limits: number[] = [];
    const fetch: typeof globalThis.fetch = async (_, init) => {
      limits.push(JSON.parse(String(init?.body)).max_tokens);
      return success();
    };
    for (const count of [12, 128]) {
      const result = await openCodeStream(model, expanded(count), { fetch }).result();
      expect(result.stopReason).toBe("stop");
    }
    expect(limits[0]).toBeGreaterThan(1000000);
    expect(limits[1]).toBeLessThanOrEqual(1048576 - 93611);
    expect(limits[1]).toBeGreaterThan(940000);
    await openCodeStream(model, expanded(128), { fetch, maxTokens: 1000000 }).result();
    expect(limits[2]).toBe(limits[1]);
    await openCodeStream(model, expanded(128), { fetch, maxTokens: 512 }).result();
    expect(limits[3]).toBe(512);
  });

  it("uses the server's smaller exact allowance without changing the transcript or tools", async () => {
    const requests: { max_tokens: number }[] = [];
    const result = await openCodeStream(model, expanded(12), {
      fetch: async (_, init) => {
        requests.push(JSON.parse(String(init?.body)));
        return requests.length === 1 ? refusal(954957) : success();
      },
    }).result();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual({ ...requests[0], max_tokens: 954957 });
    expect(result.stopReason).toBe("stop");
    expect(result.content).toMatchObject([{ type: "text", text: "Done" }]);
  });

  it.each([
    [0, 1],
    [4096, 1],
    [5000, 1],
    [3000, 2],
  ])("bounds recovery for a server allowance of %i", async (room, count) => {
    let calls = 0;
    const result = await openCodeStream(model, expanded(12), {
      maxTokens: 4096,
      fetch: async () => refusal(room - calls++),
    }).result();
    expect(calls).toBe(count);
    expect(result.stopReason).toBe("error");
  });
});

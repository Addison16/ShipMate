import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { ProviderBinder, piProviderId, probeModels, probeServer } from "./runtime.js";

async function runtime() {
  const dir = mkdtempSync(join(tmpdir(), "prov-"));
  return ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: join(dir, "models.json"),
    allowModelNetwork: false,
  });
}

describe("ProviderBinder", () => {
  it("registers self-hosted models and removes them again", async () => {
    const rt = await runtime();
    const binder = new ProviderBinder(rt);
    const ollama = {
      id: "1",
      kind: "ollama",
      label: "Ollama",
      baseUrl: "http://ollama:11434/v1",
      apiKey: null,
      models: ["qwen3:32b"],
      enabled: true,
    };
    await binder.sync([ollama]);
    expect(rt.getModel("ollama", "qwen3:32b")?.baseUrl).toBe("http://ollama:11434/v1");
    await binder.sync([{ ...ollama, enabled: false }]);
    expect(rt.getModel("ollama", "qwen3:32b")).toBeUndefined();
  });

  it("sends all tool results before screenshot attachments in a single batch", async () => {
    const rt = await runtime();
    await new ProviderBinder(rt).sync([
      {
        id: "local",
        kind: "openai-compatible",
        label: "Local",
        enabled: true,
        baseUrl: "http://localhost:8000/v1",
        apiKey: null,
        models: ["vision"],
        vision: true,
      },
    ]);
    const model = rt.getModel("local", "vision");
    if (!model) throw new Error("missing model");
    const image = { type: "image" as const, mimeType: "image/png", data: "AQID" };
    let sent: { role: string; tool_call_id?: string; content: unknown }[] = [];
    const response = await rt.completeSimple(
      model,
      {
        messages: [
          { role: "user", content: "Check the page", timestamp: 1 },
          fauxAssistantMessage([
            fauxToolCall("screenshot", {}, { id: "shot" }),
            fauxToolCall("read", {}, { id: "read" }),
          ]),
          {
            role: "toolResult",
            toolCallId: "shot",
            toolName: "screenshot",
            content: [image],
            isError: false,
            timestamp: 2,
          },
          {
            role: "toolResult",
            toolCallId: "read",
            toolName: "read",
            content: [{ type: "text", text: "Page loaded" }],
            isError: false,
            timestamp: 3,
          },
        ],
      },
      {
        fetch: async (_, init) => {
          sent = JSON.parse(String(init?.body)).messages;
          const chunk = {
            choices: [
              { index: 0, delta: { role: "assistant", content: "Done" }, finish_reason: "stop" },
            ],
          };
          return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
            headers: { "content-type": "text/event-stream" },
          });
        },
      },
    );
    expect(response.stopReason).toBe("stop");
    expect(sent.slice(-4).map((m) => m.role)).toEqual(["assistant", "tool", "tool", "user"]);
    expect(sent.slice(-3, -1).map((m) => m.tool_call_id)).toEqual(["shot", "read"]);
    expect(JSON.stringify(sent.at(-1)?.content)).toContain("data:image/png;base64,AQID");
  });

  it("tells OpenCode each local model's context size: the owner's, the server's, or 32K", async () => {
    const rt = await runtime();
    const binder = new ProviderBinder(rt);
    const local = {
      id: "1",
      kind: "openai-compatible",
      label: "Local",
      baseUrl: "http://lm:1234/v1",
      apiKey: null,
      models: ["strata", "small"],
      enabled: true,
      modelContexts: { strata: 524288 },
    };
    await binder.sync([local]);
    expect(rt.getModel("local", "strata")?.contextWindow).toBe(524288);
    // No separate output cap, including for contexts above 128K.
    expect(rt.getModel("local", "strata")?.maxTokens).toBe(524288);
    expect(rt.getModel("local", "small")?.contextWindow).toBe(32768);
    expect(rt.getModel("local", "small")?.maxTokens).toBe(32768);
    await binder.sync([{ ...local, contextWindow: 8192 }]);
    expect(rt.getModel("local", "strata")?.contextWindow).toBe(8192);
    expect(rt.getModel("local", "strata")?.maxTokens).toBe(8192);
  });

  it("uses the owner's longest reply, but never more than the context", async () => {
    const rt = await runtime();
    const binder = new ProviderBinder(rt);
    const local = {
      id: "1",
      kind: "openai-compatible",
      label: "Local",
      baseUrl: "http://lm:1234/v1",
      apiKey: null,
      models: ["strata", "small"],
      enabled: true,
      modelContexts: { strata: 524288 },
      maxOutput: 65536,
    };
    await binder.sync([local]);
    expect(rt.getModel("local", "strata")?.maxTokens).toBe(65536);
    expect(rt.getModel("local", "small")?.maxTokens).toBe(32768);
    await binder.sync([{ ...local, maxOutput: null }]);
    expect(rt.getModel("local", "strata")?.maxTokens).toBe(524288);
  });

  it("uses each advertised output limit for both local provider types and honors lower owner limits", async () => {
    const rt = await runtime();
    const binder = new ProviderBinder(rt);
    const local = {
      id: "1",
      label: "Local",
      baseUrl: "http://localhost:8000/v1",
      apiKey: null,
      enabled: true,
      models: ["a", "b", "c"],
      modelContexts: { a: 1048576, b: 65536, c: 8192 },
      modelOutputLimits: { a: 65536, c: 16384 },
    };
    const providers = [
      { ...local, kind: "openai-compatible" },
      { ...local, kind: "ollama", id: "2" },
    ];
    for (const maxOutput of [null, 16384, 131072]) {
      await binder.sync(providers.map((p) => ({ ...p, maxOutput })));
      for (const pid of ["local", "ollama"]) {
        expect(rt.getModel(pid, "a")?.maxTokens).toBe(Math.min(maxOutput ?? Infinity, 65536));
        expect(rt.getModel(pid, "b")?.maxTokens).toBe(Math.min(maxOutput ?? Infinity, 65536));
        expect(rt.getModel(pid, "c")?.maxTokens).toBe(8192);
      }
    }
  });

  it("sets runtime keys for API-key kinds", async () => {
    const rt = await runtime();
    const binder = new ProviderBinder(rt);
    const record = {
      id: "2",
      kind: "anthropic",
      label: "Anthropic",
      baseUrl: null,
      apiKey: "sk-test",
      models: [],
      enabled: true,
    };
    await binder.sync([record]);
    expect(rt.hasConfiguredAuth("anthropic")).toBe(true);
    await binder.sync([]);
    expect(rt.getProviderAuthStatus("anthropic").source).not.toBe("runtime");
  });

  it("names OpenAI-compatible providers after their label", () => {
    expect(piProviderId({ kind: "openai-compatible", label: "LM Studio" })).toBe("lm-studio");
    expect(piProviderId({ kind: "openai", label: "whatever" })).toBe("openai");
  });
});

describe("ProviderBinder vision", () => {
  it("gives a self-hosted model photos when the server or the owner says it sees them", async () => {
    const rt = await runtime();
    const binder = new ProviderBinder(rt);
    const local = {
      id: "1",
      kind: "openai-compatible",
      label: "Strata",
      baseUrl: "http://strata:1234/v1",
      apiKey: null,
      models: ["eyes", "blind"],
      enabled: true,
      modelVision: { eyes: true },
    };
    const input = (id: string) => rt.getModels().find((m) => m.id === id)?.input;
    await binder.sync([local]);
    expect(input("eyes")).toEqual(["text", "image"]);
    expect(input("blind")).toEqual(["text"]);
    await binder.sync([{ ...local, vision: true }]);
    expect(input("blind")).toEqual(["text", "image"]);
    await binder.sync([{ ...local, vision: false }]);
    expect(input("eyes")).toEqual(["text"]);
  });
});

describe("probeModels", () => {
  it("reads OpenAI-style and Ollama-style lists", async () => {
    const fake = (async () =>
      new Response(JSON.stringify({ data: [{ id: "b" }, { id: "a" }], models: [{ name: "a" }] }), {
        status: 200,
      })) as unknown as typeof fetch;
    expect(await probeModels("http://x/v1/", null, fake)).toEqual(["a", "b"]);
  });
});

describe("probeServer", () => {
  const server =
    (routes: Record<string, unknown>) =>
    async (url: string | URL | Request): Promise<Response> => {
      const body = routes[String(url)];
      return body === undefined
        ? new Response("not found", { status: 404 })
        : new Response(JSON.stringify(body), { status: 200 });
    };

  it("reads context sizes from the model list", async () => {
    const fake = server({
      "http://x/v1/models": {
        data: [
          { id: "llama", meta: { n_ctx: 65536, n_ctx_train: 131072 } },
          { id: "vllm", max_model_len: 524288 },
          { id: "lms", loaded_context_length: 32768, max_context_length: 262144 },
        ],
      },
    }) as unknown as typeof fetch;
    expect(await probeServer("http://x/v1", null, fake)).toEqual({
      models: ["llama", "lms", "vllm"],
      contexts: { llama: 65536, vllm: 524288, lms: 32768 },
      vision: {},
    });
  });

  it("reads separate per-model output limits and ignores sampling defaults and invalid sizes", async () => {
    const fake = server({
      "http://x/v1/models": {
        data: [
          { id: "a", max_output_tokens: 8192 },
          { id: "b", max_completion_tokens: "4096" },
          { id: "c", max_tokens: 1024, num_predict: 256, max_output_tokens: -1 },
          { id: "d", max_output_tokens: 0, max_completion_tokens: 0.5 },
          { id: "e", max_output_tokens: 32768, top_provider: { max_completion_tokens: 16384 } },
        ],
      },
    });
    expect((await probeServer("http://x/v1", null, fake)).outputLimits).toEqual({
      a: 8192,
      b: 4096,
      e: 16384,
    });
  });

  it("asks the server's own endpoints when the list says nothing", async () => {
    const fake = server({
      "http://x/v1/models": { data: [{ id: "strata" }, { id: "qwen3:4b" }, { id: "other" }] },
      "http://x/api/v0/models": { data: [{ id: "strata", max_context_length: 524288 }] },
      "http://x/api/ps": { models: [{ name: "qwen3:4b", context_length: 8192 }] },
    }) as unknown as typeof fetch;
    expect((await probeServer("http://x/v1", null, fake)).contexts).toEqual({
      strata: 524288,
      "qwen3:4b": 8192,
    });
  });

  it("prefers llama.cpp's loaded size over the size the model was trained on", async () => {
    const list = { data: [{ id: "m", meta: { n_ctx_train: 524288 } }] };
    const loaded = server({
      "http://x/v1/models": list,
      "http://x/props": { default_generation_settings: { n_ctx: 32768 } },
    }) as unknown as typeof fetch;
    expect((await probeServer("http://x/v1", null, loaded)).contexts).toEqual({ m: 32768 });
    const bare = server({ "http://x/v1/models": list }) as unknown as typeof fetch;
    expect((await probeServer("http://x/v1", null, bare)).contexts).toEqual({ m: 524288 });
  });

  it("uses llama.cpp's server-wide size for models it does not list one for", async () => {
    const fake = server({
      "http://x/v1/models": { data: [{ id: "m" }] },
      "http://x/props": { default_generation_settings: { n_ctx: 16384 } },
    }) as unknown as typeof fetch;
    expect((await probeServer("http://x/v1", null, fake)).contexts).toEqual({ m: 16384 });
  });

  it("finds which models can see photos", async () => {
    const fake = server({
      "http://x/v1/models": {
        data: [
          { id: "cpp-eyes", architecture: { input_modalities: ["text", "image"] } },
          { id: "cpp-text", architecture: { input_modalities: ["text"] } },
          { id: "strata" },
          { id: "lms-text" },
        ],
      },
      "http://x/api/v0/models": {
        data: [
          { id: "strata", type: "vlm" },
          { id: "lms-text", type: "llm" },
        ],
      },
    }) as unknown as typeof fetch;
    expect((await probeServer("http://x/v1", null, fake)).vision).toEqual({
      "cpp-eyes": true,
      "cpp-text": false,
      strata: true,
      "lms-text": false,
    });
  });

  it("asks Ollama about each model, and llama.cpp about its one model", async () => {
    const ollama = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) === "http://o/v1/models") {
        return new Response(JSON.stringify({ data: [{ id: "llava" }, { id: "qwen3" }] }));
      }
      if (String(url) === "http://o/api/show") {
        const { model } = JSON.parse(String(init?.body));
        const capabilities = model === "llava" ? ["completion", "vision"] : ["completion"];
        return new Response(JSON.stringify({ capabilities }));
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    expect((await probeServer("http://o/v1", null, ollama)).vision).toEqual({
      llava: true,
      qwen3: false,
    });

    const cpp = server({
      "http://x/v1/models": { data: [{ id: "m" }] },
      "http://x/props": { modalities: { vision: true } },
    }) as unknown as typeof fetch;
    expect((await probeServer("http://x/v1", null, cpp)).vision).toEqual({ m: true });
  });

  it("says nothing when the server doesn't", async () => {
    const fake = server({
      "http://x/v1/models": { data: [{ id: "m" }] },
    }) as unknown as typeof fetch;
    expect((await probeServer("http://x/v1", null, fake)).vision).toEqual({});
  });

  it("uses llama.cpp's active template despite a duplicate completion-only model entry", async () => {
    const model = {
      id: "q",
      owned_by: "llamacpp",
      meta: { n_ctx: 16384 },
      architecture: { input_modalities: ["text"] },
    };
    const listing = { data: [model], models: [{ name: "q", capabilities: ["completion"] }] };
    const probe = (props?: object) =>
      probeServer(
        "http://x/v1",
        null,
        server({
          "http://x/v1/models": listing,
          "http://x/props": props,
        }) as typeof fetch,
      );
    expect(
      (await probe({ chat_template_caps: { supports_tools: true, supports_tool_calls: true } }))
        .capabilities,
    ).toEqual({ q: { tools: true } });
    expect(
      (await probe({ chat_template_caps: { supports_tools: true, supports_tool_calls: false } }))
        .capabilities,
    ).toEqual({ q: { tools: false } });
    expect((await probe({ total_slots: 1 })).capabilities).toEqual({ q: { slots: 1 } });
    expect((await probe({ total_slots: 4 })).capabilities).toEqual({ q: { slots: 4 } });
    expect((await probe({ total_slots: -1 })).capabilities).toBeUndefined();
    expect((await probe()).capabilities).toBeUndefined();
  });

  it("keeps explicit per-model limits and never applies one server template across models", async () => {
    const probe = (data: unknown[]) =>
      probeServer(
        "http://x/v1",
        null,
        server({
          "http://x/v1/models": { data, models: [{ name: "q", capabilities: ["completion"] }] },
          "http://x/props": { chat_template_caps: { supports_tools: true } },
        }) as typeof fetch,
      );
    expect(
      (await probe([{ id: "q", supports_tools: false, supports_reasoning: true }])).capabilities,
    ).toEqual({ q: { tools: false, thinking: true } });
    expect((await probe([{ id: "q", supports_tools: true }])).capabilities).toEqual({
      q: { tools: true },
    });
    expect((await probe([{ id: "q" }, { id: "other" }])).capabilities).toEqual({
      q: { tools: false },
    });
  });

  it("recognizes explicit thinking and tool support without guessing from names", async () => {
    const fake = server({
      "http://x/v1/models": {
        data: [
          { id: "one", capabilities: ["completion", "thinking", "tools"] },
          { id: "two", capabilities: ["completion"] },
          { id: "think-vision-tools", context_length: 4096 },
        ],
      },
    }) as unknown as typeof fetch;
    expect((await probeServer("http://x/v1", null, fake)).capabilities).toEqual({
      one: { thinking: true, tools: true },
      two: { tools: false },
    });
  });
});

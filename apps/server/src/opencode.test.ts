import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { CrewRegistry, createCrewSession } from "@shipmate/crew";
import { ProviderBinder } from "@shipmate/providers";
import { describe, expect, it } from "vitest";

const template = new URL("../../../templates/crew/captain", import.meta.url).pathname;
const model = "mistral-5-nano-preview";
interface Request {
  model: string;
  stream: boolean;
  max_tokens: number;
  tools: { function: { name: string; parameters: object } }[];
  messages: { role: string; tool_call_id?: string; content: unknown }[];
}

describe("OpenCode with a self-hosted model", () => {
  it.each(["tool_calls", "length"])(
    "handles a streamed %s response and reopens the transcript",
    async (finish) => {
      const dir = mkdtempSync(join(tmpdir(), "shipmate-opencode-"));
      const requests: Request[] = [];
      const headers: (string | undefined)[] = [];
      const server = createServer(async (req, res) => {
        if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
        let body = "";
        for await (const chunk of req) body += chunk.toString();
        requests.push(JSON.parse(body));
        headers.push(req.headers.authorization);
        res.writeHead(200, { "content-type": "text/event-stream" });
        const send = (delta: object, reason: string | null = null) => {
          const chunk = {
            id: "chatcmpl-1",
            model,
            object: "chat.completion.chunk",
            created: 1,
            choices: [{ index: 0, delta, finish_reason: reason }],
            ...(reason
              ? { usage: { prompt_tokens: 23, completion_tokens: 7, total_tokens: 30 } }
              : {}),
          };
          res.write(`data: ${JSON.stringify(chunk)}\n\n`);
        };
        if (requests.length === 1) {
          send({ role: "assistant", reasoning_content: "Inspect the note." });
          send({
            tool_calls: [
              {
                index: 0,
                id: "read00001",
                type: "function",
                function: { name: "read", arguments: '{"path":' },
              },
            ],
          });
          send({ tool_calls: [{ index: 0, function: { arguments: '"note.txt"}' } }] });
          send({}, finish);
        } else {
          send({ role: "assistant", content: "All " });
          send({ content: "done." }, "stop");
        }
        res.end("data: [DONE]\n\n");
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      try {
        const runtime = await ModelRuntime.create({
          authPath: join(dir, "auth.json"),
          modelsPath: null,
          allowModelNetwork: false,
        });
        const apiKey = finish === "length" ? null : "local-test-token";
        await new ProviderBinder(runtime).sync([
          {
            id: "local",
            kind: "openai-compatible",
            label: "Local",
            enabled: true,
            apiKey,
            baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
            models: [model],
            contextWindow: 32768,
            maxOutput: 4096,
          },
        ]);
        const crew = new CrewRegistry(join(dir, "crew")).seedCaptain(template, {
          model: `local/${model}`,
        });
        crew.manifest.tools = ["read"];
        writeFileSync(join(crew.dir, "note.txt"), "APRICOT");
        const options = {
          crew,
          agentDir: dir,
          modelRuntime: runtime,
          isSelfHosted: (p: string) => p === "local",
        };
        const audit: string[] = [];
        const first = await createCrewSession({
          ...options,
          approvals: () => ({
            request: async () => "allow",
            remember: async () => {},
            audit: ({ toolName }) => audit.push(toolName),
          }),
        });
        const results: { toolCallId: string; isError: boolean }[] = [];
        let answer = "";
        first.subscribe((event) => {
          if (event.type === "tool_execution_end")
            results.push({ toolCallId: event.toolCallId, isError: event.isError });
          if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta")
            answer += event.assistantMessageEvent.delta;
        });
        try {
          await first.prompt("Read note.txt");
          expect(first.session.agent.state.errorMessage).toBeUndefined();
          expect(requests[0]).toMatchObject({ model, stream: true, max_tokens: 4096 });
          expect(headers[0]).toBe(apiKey ? `Bearer ${apiKey}` : undefined);
          expect(requests[0]?.tools.map((t) => t.function.name)).toEqual(["read"]);
          expect(requests[0]?.tools[0]?.function.parameters).toMatchObject({
            properties: { path: {} },
          });
          expect(JSON.stringify(requests[0]?.messages)).toContain("OpenCode");
          expect(results).toEqual([{ toolCallId: "read00001", isError: finish === "length" }]);
          expect(audit).toEqual(finish === "length" ? [] : ["read"]);
          if (finish === "length") {
            expect(requests).toHaveLength(1);
            expect(JSON.stringify(first.session.messages)).not.toContain("APRICOT");
            return;
          }
          expect(requests).toHaveLength(2);
          expect(requests[1]?.messages.find((m) => m.role === "tool")).toMatchObject({
            tool_call_id: "read00001",
            content: expect.stringContaining("APRICOT"),
          });
          expect(answer).toBe("All done.");
          expect(first.session.messages.at(-1)).toMatchObject({ usage: { input: 23, output: 7 } });
        } finally {
          first.dispose();
        }
        const file = first.sessionFile;
        if (!file || !existsSync(file)) throw new Error("Transcript was not saved.");
        crew.manifest.tools = ["edit"];
        const resumed = await createCrewSession({ ...options, sessionFile: file });
        try {
          await resumed.prompt("What did the note say?");
          expect(requests).toHaveLength(3);
          expect(JSON.stringify(requests[2]?.messages)).toContain("APRICOT");
          expect(requests[2]?.tools.map((t) => t.function.name)).toEqual(["edit"]);
        } finally {
          resumed.dispose();
        }
      } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

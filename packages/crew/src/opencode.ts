import {
  Agent,
  type AgentEvent,
  type AgentMessage,
  type AgentToolCall,
  type AgentToolCallOutcome,
  type AgentTurnContext,
  runToolCall,
} from "@earendil-works/pi-agent-core";
import {
  type AssistantMessage,
  contentText,
  getCurrentTools,
  getToolStateChanges,
  type ImageContent,
  normalizeContext,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";
import { AI, Api, Provider, StreamEvent, tool } from "@opencode/ai";

type Listener = Parameters<Agent["subscribe"]>[0];
type Request = Parameters<Api.StreamFunction>[0];

interface Step {
  message: AssistantMessage;
  calls: Map<string, AgentToolCall>;
  outcomes: Map<string, AgentToolCallOutcome>;
  sequential: boolean;
  pending: Promise<void>;
}

/**
 * OpenCode owns the tool loop. AgentSession remains the adapter for Shipmate's JSONL
 * transcript, provider credentials, extensions, compaction and retry notifications.
 * Both entry points run ai.loop, including retries and resumed conversations.
 * No OpenCode daemon, workspace config, second shell or global credentials.
 */
export class OpenCodeAgent extends Agent {
  readonly #pending = new Set<string>();
  readonly #listeners = new Set<Listener>();
  #controller?: AbortController | undefined;
  #idle = Promise.resolve();
  readonly #steering: AgentMessage[] = [];
  readonly #followUps: AgentMessage[] = [];

  override subscribe(listener: Listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  override get signal(): AbortSignal | undefined {
    return this.#controller?.signal;
  }
  override abort() {
    this.#controller?.abort();
  }
  override waitForIdle() {
    return this.#idle;
  }
  override steer(message: AgentMessage) {
    this.#steering.push(message);
  }
  override followUp(message: AgentMessage) {
    this.#followUps.push(message);
  }
  override clearSteeringQueue() {
    this.#steering.length = 0;
  }
  override clearFollowUpQueue() {
    this.#followUps.length = 0;
  }
  override clearAllQueues() {
    this.clearSteeringQueue();
    this.clearFollowUpQueue();
  }
  override hasQueuedMessages() {
    return Boolean(this.#steering.length || this.#followUps.length);
  }
  override peekQueuedMessages() {
    const steering = this.#steering.length > 0;
    const queue = steering ? this.#steering : this.#followUps;
    const mode = steering ? this.steeringMode : this.followUpMode;
    return queue.slice(0, mode === "all" ? queue.length : 1);
  }

  #drain(allowFollowUp: boolean) {
    if (!this.#steering.length && !allowFollowUp) return [];
    const queue = this.#steering.length ? this.#steering : this.#followUps;
    return queue.splice(0, this.peekQueuedMessages().length);
  }

  override prompt(input: AgentMessage | AgentMessage[] | string, images?: ImageContent[]) {
    if (typeof input === "string") {
      return this.#run([
        {
          role: "user",
          content: [{ type: "text", text: input }, ...(images ?? [])],
          timestamp: Date.now(),
        },
      ]);
    }
    return this.#run(Array.isArray(input) ? input : [input]);
  }

  override continue() {
    return this.#run(this.#drain(true));
  }

  /** Keep the session and UI in sync, including a review replacing the final message. */
  async #emit(event: AgentEvent) {
    const signal = this.signal;
    if (!signal) throw new Error("No active OpenCode turn");
    const state = this.state;
    switch (event.type) {
      case "message_start":
      case "message_update":
        Object.assign(state, { streamingMessage: event.message });
        break;
      case "message_end":
        Object.assign(state, { streamingMessage: undefined });
        state.messages.push(event.message);
        break;
      case "tool_execution_start":
        this.#pending.add(event.toolCallId);
        break;
      case "tool_execution_end":
        this.#pending.delete(event.toolCallId);
        break;
      case "turn_end":
        if (event.message.role === "assistant")
          Object.assign(state, { errorMessage: event.message.errorMessage });
        break;
    }
    for (const listener of this.#listeners) await listener(event, signal);
  }

  async #append(message: AgentMessage, added: AgentMessage[], started = false) {
    if (!started) await this.#emit({ type: "message_start", message });
    await this.#emit({ type: "message_end", message });
    added.push(message);
  }

  /** Record schema changes before applying the per-request filter. A resumed chat can
   * gain or lose tools, and must never inherit permissions from its old transcript. */
  async #begin(messages: AgentMessage[], added: AgentMessage[]) {
    await this.#emit({ type: "turn_start" });
    const { toolsAdded, toolsRemoved } = getToolStateChanges(
      getCurrentTools(this.state.messages),
      this.state.tools,
    );
    if (toolsAdded.length || toolsRemoved.length) {
      const first = messages[0];
      const system = first?.role === "system" ? first : undefined;
      await this.#append(
        {
          role: "system",
          content: "",
          timestamp: Date.now(),
          ...system,
          ...(toolsAdded.length ? { toolsAdded } : {}),
          ...(toolsRemoved.length ? { toolsRemoved } : {}),
        },
        added,
      );
      if (system) messages = messages.slice(1);
    }
    for (const message of messages) await this.#append(message, added);
  }

  #context() {
    return { messages: this.state.messages.slice(), tools: this.state.tools.slice() };
  }

  /** Resolve auth and the visible tool set again after each result, expansion or steer. */
  async #completion(signal: AbortSignal, added: AgentMessage[]) {
    const request = await this.prepareRequest?.(
      {
        context: this.#context(),
        model: this.state.model,
        thinkingLevel: this.state.thinkingLevel,
      },
      signal,
    );
    const model = request?.model ?? this.state.model;
    const thinkingLevel = request?.thinkingLevel ?? this.state.thinkingLevel;
    const history = request?.context?.messages ?? this.state.messages;
    const messages = (await this.transformContext?.(history, signal)) ?? history;
    const context = normalizeContext({ messages: await this.convertToLlm(messages) });
    signal.throwIfAborted();
    const response = await this.streamFunction(model, context, {
      signal,
      ...(this.sessionId ? { sessionId: this.sessionId } : {}),
      ...(thinkingLevel === "off" ? {} : { reasoning: thinkingLevel }),
    });
    let started = false;
    for await (const event of response) {
      if (event.type === "start") {
        started = true;
        await this.#emit({ type: "message_start", message: { ...event.partial } });
      } else if ("partial" in event) {
        await this.#emit({
          type: "message_update",
          message: { ...event.partial },
          assistantMessageEvent: event,
        });
      }
    }
    const message = await response.result();
    message.thinkingLevel = thinkingLevel;
    await this.#append(message, added, started);
    return message;
  }

  async #execute(step: Step, id: string, name: string, input: unknown, signal: AbortSignal) {
    const call = step.calls.get(id);
    if (!call || call.name !== name || step.outcomes.has(id)) throw new Error("Invalid tool call");
    const execute = async () => {
      signal.throwIfAborted();
      const info = { toolCallId: call.id, toolName: name, args: input };
      await this.#emit({ type: "tool_execution_start", ...info });
      // One invocation through the same schema, approvals and guard as nested browser calls.
      const outcome = await runToolCall(call, {
        tools: this.state.tools,
        assistantMessage: step.message,
        context: this.#context(),
        signal,
        ...(this.beforeToolCall ? { beforeToolCall: this.beforeToolCall } : {}),
        ...(this.afterToolCall ? { afterToolCall: this.afterToolCall } : {}),
        onUpdate: (partialResult) =>
          this.#emit({ type: "tool_execution_update", ...info, partialResult }),
      });
      step.outcomes.set(id, outcome);
      await this.#emit({
        type: "tool_execution_end",
        toolCallId: call.id,
        toolName: name,
        isError: outcome.isError,
        result: outcome.result,
      });
      return contentText(outcome.result.content);
    };
    // OpenCode dispatches independent calls in parallel. A browser or other ordered tool
    // makes its entire batch sequential, so a lookup cannot race a preceding mutation.
    const result = step.sequential ? step.pending.then(execute) : execute();
    if (step.sequential)
      step.pending = result.then(
        () => {},
        () => {},
      );
    return result;
  }

  /** Recover full-fidelity results (including images and audit metadata) in OpenCode order. */
  async #finish(step: Step, added: AgentMessage[], signal: AbortSignal, request?: Request) {
    const toolResults: ToolResultMessage[] = [];
    const replies = request?.messages.slice(-step.calls.size) ?? [];
    for (const [id, call] of step.calls) {
      const outcome = step.outcomes.get(id);
      const reply = replies[toolResults.length]?.content[0];
      const failure =
        step.message.stopReason === "length"
          ? "The response hit the output token limit. Re-issue the tool call with complete arguments."
          : reply?.type === "tool-result" && reply.id === id && reply.result.type === "error"
            ? String(reply.result.value)
            : "Tool unavailable or interrupted.";
      if (!outcome) {
        await this.#emit({
          type: "tool_execution_start",
          toolCallId: call.id,
          toolName: call.name,
          args: call.arguments,
        });
        await this.#emit({
          type: "tool_execution_end",
          toolCallId: call.id,
          toolName: call.name,
          isError: true,
          result: { content: [{ type: "text", text: failure }] },
        });
      }
      const result: ToolResultMessage = {
        role: "toolResult",
        toolName: call.name,
        toolCallId: call.id,
        content: outcome?.result.content ?? [{ type: "text", text: failure }],
        isError: outcome?.isError ?? true,
        ...(outcome?.result.details !== undefined ? { details: outcome.result.details } : {}),
        ...(outcome?.result.usage ? { usage: outcome.result.usage } : {}),
        ...(outcome?.durationMs !== undefined ? { durationMs: outcome.durationMs } : {}),
        timestamp: Date.now(),
      };
      await this.#append(result, added);
      toolResults.push(result);
    }
    const turn: AgentTurnContext = {
      message: step.message,
      toolResults,
      context: this.#context(),
      newMessages: added,
    };
    const decision = await this.finishTurn?.(turn, signal);
    await this.#emit({ type: "turn_end", message: step.message, toolResults });
    const terminate =
      step.calls.size > 0 &&
      [...step.calls.keys()].every((key) => step.outcomes.get(key)?.result.terminate);
    if (decision?.action === "end" || terminate || signal.aborted) return;
    return turn;
  }

  async #run(prompts: AgentMessage[]) {
    if (this.#controller) throw new Error("OpenCode is already processing this conversation.");
    const controller = new AbortController();
    this.#controller = controller;
    let resolve!: () => void;
    this.#idle = new Promise<void>((done) => {
      resolve = done;
    });
    Object.assign(this.state, {
      isStreaming: true,
      errorMessage: undefined,
      pendingToolCalls: this.#pending,
    });
    const added: AgentMessage[] = [];
    const { signal } = controller;
    const ai = AI.make();
    let step: Step | undefined;
    try {
      await this.#emit({ type: "agent_start" });
      await this.#begin(prompts, added);
      const tools = this.state.tools.map((definition) =>
        tool({
          name: definition.name,
          description: definition.description,
          input: definition.parameters,
          execute: async (input, ctx) => {
            if (!step) throw new Error("Tool called outside an OpenCode step.");
            return this.#execute(
              step,
              ctx.id,
              ctx.name,
              input,
              AbortSignal.any([signal, ctx.signal]),
            );
          },
        }),
      );
      // The API adapter replays Shipmate's authoritative session on each request. That keeps
      // credentials, attachments, review and context compaction inside the existing provider.
      const agent = this;
      const api = Api.make({
        name: "shipmate",
        kind: "language",
        async *stream(request) {
          if (step) {
            const previous = step;
            step = undefined;
            const turn = await agent.#finish(previous, added, signal, request);
            if (!turn) {
              yield StreamEvent.finish({ reason: "stop" });
              return;
            }
            const update = await agent.prepareNextTurnWithContext?.(turn, signal);
            await agent.#begin([...(update?.messages ?? []), ...agent.#drain(false)], added);
          }
          const message = await agent.#completion(signal, added);
          const calls = new Map<string, AgentToolCall>();
          const ordered = new Set(["bash", "powershell", "edit", "write"]);
          for (const item of agent.state.tools) {
            if (item.executionMode === "sequential") ordered.add(item.name);
          }
          for (const part of message.content) {
            if (part.type === "toolCall")
              calls.set(`step-${added.length}-call-${calls.size}`, part);
          }
          step = {
            message,
            calls,
            outcomes: new Map(),
            pending: Promise.resolve(),
            sequential: [...calls.values()].some((call) => ordered.has(call.name)),
          };
          const text = contentText(message.content);
          if (text) yield StreamEvent.textDelta({ id: "answer", text });
          const failed = message.stopReason === "error" || message.stopReason === "aborted";
          const truncated = message.stopReason === "length";
          if (!failed && !truncated && !signal.aborted) {
            for (const [id, call] of calls) {
              yield StreamEvent.toolCall({ id, name: call.name, input: call.arguments });
            }
          }
          yield StreamEvent.finish({
            reason: failed ? "error" : truncated ? "length" : calls.size ? "tool-calls" : "stop",
          });
        },
      });
      const provider = Provider.make({ id: "shipmate", apis: { language: api } });
      // OpenCode continues automatically after tools. A text-only answer ends its stream,
      // so consume any queued input here before signaling agent_end to Shipmate.
      while (!signal.aborted) {
        const user = this.state.messages.findLast((m) => m.role === "user");
        const events = ai.loop({
          model: provider().model(this.state.model.id),
          prompt: user ? contentText(user.content) : "",
          tools,
        });
        let next: AgentTurnContext | undefined;
        for await (const event of events) {
          if (event.type === "finish" && step) {
            next = await this.#finish(step, added, signal);
            step = undefined;
          }
        }
        if (next?.message.stopReason !== "stop" || !this.hasQueuedMessages() || signal.aborted)
          break;
        const update = await this.prepareNextTurnWithContext?.(next, signal);
        await this.#begin([...(update?.messages ?? []), ...this.#drain(true)], added);
      }
    } catch (error) {
      const model = this.state.model;
      const message: AssistantMessage = {
        role: "assistant",
        api: model.api,
        model: model.id,
        provider: model.provider,
        content: [],
        timestamp: Date.now(),
        stopReason: signal.aborted ? "aborted" : "error",
        errorMessage: error instanceof Error ? error.message : String(error),
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      await this.#append(message, added);
      await this.#emit({ type: "turn_end", message, toolResults: [] });
    } finally {
      try {
        await ai.dispose();
        await this.#emit({ type: "agent_end", messages: added });
      } finally {
        Object.assign(this.state, { isStreaming: false, streamingMessage: undefined });
        this.#pending.clear();
        this.#controller = undefined;
        resolve();
      }
    }
  }
}

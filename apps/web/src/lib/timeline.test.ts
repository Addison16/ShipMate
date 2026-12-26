import type { MessageDto, ServerEvent } from "@shipmate/core";
import { describe, expect, it } from "vitest";
import {
  initialTimeline,
  metaTools,
  steeringStream,
  type TimelineAction,
  type TimelineState,
  timelineReducer,
} from "./timeline.js";

const CID = "c1";
const captain = { slug: "captain", name: "Captain" };
const galley = { slug: "galley", name: "Galley" };

function run(events: ServerEvent[], start?: TimelineState): TimelineState {
  let s = start ?? timelineReducer(initialTimeline, { type: "open", conversationId: CID });
  for (const event of events) s = timelineReducer(s, { type: "event", event } as TimelineAction);
  return s;
}

function crewMessage(
  id: string,
  crew: { slug: string; name: string },
  content: string,
  meta: MessageDto["meta"] = null,
): MessageDto {
  return {
    id,
    conversationId: CID,
    role: "assistant",
    content,
    author: { kind: "crew", ...crew },
    meta,
    createdAt: "2026-10-11T00:00:00.000Z",
  };
}

describe("timelineReducer", () => {
  it("offers steering only to the writer and keeps each update before the live reply", () => {
    const stream = { streamId: "reply", crew: captain, text: "", tools: [] };
    const progress = { phase: "waiting", steerUserId: "writer" } as const;
    const ids = { conversationId: CID, streamId: stream.streamId };
    const busy = run([
      { type: "status", conversationId: CID, busy: true },
      { type: "stream_start", ...ids, crew: captain },
    ]);
    expect(steeringStream(busy, "writer")).toBeUndefined();
    const active = run([{ type: "reply_progress", ...ids, progress }], busy);
    const live = run([
      {
        type: "live",
        conversationId: CID,
        busy: true,
        items: [{ kind: "stream", ...stream, progress }],
      },
    ]);
    for (const state of [active, live]) {
      expect(steeringStream(state, "writer")).toBe("reply");
      expect(steeringStream(state, "someone else")).toBeUndefined();
      const direction: ServerEvent = {
        type: "message",
        conversationId: CID,
        message: {
          ...crewMessage("update", captain, "Use the second one.", { steerStreamId: "reply" }),
          role: "user",
          author: { kind: "user", id: "writer", name: "Writer" },
        },
      };
      const changed = run([direction, direction], state);
      expect(changed.items.map((it) => it.key)).toEqual(["m:update", "s:reply"]);
      const done = run([{ type: "stream_end", ...ids }], changed);
      expect(steeringStream(done, "writer")).toBeUndefined();
      expect(
        steeringStream(
          run([{ type: "status", conversationId: CID, busy: false }], changed),
          "writer",
        ),
      ).toBeUndefined();
    }
  });

  it("keeps progress per bubble, resyncs on reconnect and stops activity on cancellation", () => {
    const ids = { conversationId: CID, streamId: "a" };
    const route = { requested: "openrouter/free", resolved: "example/model:free" };
    const before = run([
      { type: "stream_start", ...ids, crew: captain },
      { type: "stream_start", conversationId: CID, streamId: "b", crew: galley },
      { type: "reply_progress", ...ids, progress: { phase: "memory" } },
      {
        type: "reply_progress",
        ...ids,
        conversationId: "elsewhere",
        progress: { phase: "drafting" },
      },
    ]);
    expect(before.items[0]).toMatchObject({ progress: { phase: "memory" } });
    expect(before.items[1]).not.toHaveProperty("progress");
    const after = run(
      [
        {
          type: "live",
          conversationId: CID,
          busy: true,
          items: [
            {
              kind: "stream",
              streamId: "a",
              crew: captain,
              text: "Here",
              startedAt: 1234,
              progress: { phase: "writing", openRouter: route },
              tools: [],
            },
          ],
        },
      ],
      before,
    );
    expect(after.items).toHaveLength(1);
    expect(after.items[0]).toMatchObject({
      startedAt: 1234,
      progress: { phase: "writing", openRouter: route },
    });
    const done = run(
      [
        {
          type: "tool",
          ...ids,
          phase: "start",
          toolName: "search_web",
          toolCallId: "t",
          summary: "",
        },
        { type: "status", conversationId: CID, busy: false },
        { type: "reply_progress", ...ids, progress: { phase: "reviewing" } },
      ],
      after,
    );
    expect(done.items[0]).toMatchObject({
      done: true,
      progress: { phase: "writing" },
      tools: [{ running: false }],
    });
  });

  it.each(["local_plan", "answer_review"])(
    "shows the %s failure before the model on live and reloaded rows",
    (toolName) => {
      const ids = { conversationId: CID, streamId: "s1" };
      const tool = { ...ids, type: "tool" as const, toolName, toolCallId: "t1" };
      const summary = "Request timed out after 60 seconds. · local/model";
      const state = run([
        { type: "stream_start", ...ids, crew: captain },
        { ...tool, phase: "start", summary: "local/model" },
        { ...tool, phase: "end", summary, isError: true },
      ]);
      const saved = crewMessage("saved", captain, "Answer", {
        tools: [{ toolName, toolCallId: "t1", summary, isError: true }],
      });
      const item = state.items[0];
      expect(item?.kind === "stream" && item.tools).toEqual(metaTools(saved));
    },
  );

  it("accumulates deltas and tool chips per stream", () => {
    const s = run([
      { type: "status", conversationId: CID, busy: true },
      { type: "stream_start", conversationId: CID, streamId: "s1", crew: captain },
      { type: "delta", conversationId: CID, streamId: "s1", text: "Hel" },
      {
        type: "tool",
        conversationId: CID,
        streamId: "s1",
        phase: "start",
        toolCallId: "t1",
        toolName: "web_fetch",
        summary: "example.com",
      },
      {
        type: "tool",
        conversationId: CID,
        streamId: "s1",
        phase: "end",
        toolCallId: "t1",
        toolName: "web_fetch",
        summary: "404",
        isError: true,
      },
      { type: "delta", conversationId: CID, streamId: "s1", text: "lo" },
    ]);
    expect(s.busy).toBe(true);
    expect(s.items).toHaveLength(1);
    const item = s.items[0];
    expect(item?.kind).toBe("stream");
    if (item?.kind !== "stream") return;
    expect(item.text).toBe("Hello");
    expect(item.tools).toEqual([
      {
        id: "t1",
        name: "web_fetch",
        preview: "example.com",
        summary: "404",
        running: false,
        isError: true,
      },
    ]);
    const message = crewMessage("saved", captain, "Hello", {
      tools: [{ toolName: "web_fetch", isError: true }],
    });
    const saved = run(
      [
        { type: "stream_end", conversationId: CID, streamId: "s1" },
        { type: "message", conversationId: CID, message },
      ],
      s,
    );
    const refreshed = timelineReducer(saved, {
      type: "loaded",
      conversationId: CID,
      messages: [message],
    });
    for (const state of [saved, refreshed]) {
      expect(state.items).toEqual([
        { kind: "message", key: item.key, message, liveTools: item.tools },
      ]);
    }
    const changed = timelineReducer(saved, {
      type: "loaded",
      conversationId: CID,
      messages: [{ ...message, meta: { tools: ["read"] } }],
    });
    expect(changed.items[0]).not.toHaveProperty("liveTools");
    expect(JSON.stringify(message.meta)).not.toContain("example.com");
    expect(timelineReducer(refreshed, { type: "open", conversationId: "other" }).items).toEqual([]);
  });

  it("reads old tool names, saved failures and detailed passes without inventing previews", () => {
    const tools = metaTools(
      crewMessage("old", captain, "Hi", {
        tools: [
          "bash",
          null,
          { toolName: "bash", isError: true },
          { name: "answer_review", summary: "reviewed" },
          4,
        ],
      }),
    );
    expect(tools).toMatchObject([
      { id: "0", name: "bash", summary: "", isError: false },
      { id: "2", name: "bash", summary: "", isError: true },
      { id: "3", name: "answer_review", summary: "reviewed" },
    ]);
  });

  it("lets the saved note about a failed reply replace the live error", () => {
    const note: MessageDto = {
      id: "n1",
      conversationId: CID,
      role: "system",
      content: "Captain stopped before finishing: the model refused",
      author: { kind: "system" },
      meta: { turnError: true },
      createdAt: "2026-10-11T00:00:00.000Z",
    };
    const s = run([
      { type: "error", conversationId: CID, message: "the model refused" },
      { type: "message", conversationId: CID, message: note },
    ]);
    expect(s.error).toBeNull();
    expect(s.items.map((it) => it.kind)).toEqual(["message"]);
  });

  it("drops the live error when a reload brings its saved note", () => {
    const note: MessageDto = {
      id: "n1",
      conversationId: CID,
      role: "system",
      content: "Captain stopped before finishing: the model refused",
      author: { kind: "system" },
      meta: { turnError: true },
      createdAt: "2026-10-11T00:00:00.000Z",
    };
    const s0 = run([{ type: "error", conversationId: CID, message: "the model refused" }]);
    const s = timelineReducer(s0, { type: "loaded", conversationId: CID, messages: [note] });
    expect(s.error).toBeNull();
  });

  it("ignores events for other conversations", () => {
    const s = run([
      { type: "stream_start", conversationId: "other", streamId: "x", crew: captain },
      { type: "status", conversationId: "other", busy: true },
    ]);
    expect(s.items).toEqual([]);
    expect(s.busy).toBe(false);
  });

  it("replaces a finished stream with the persisted message in place", () => {
    const s = run([
      { type: "stream_start", conversationId: CID, streamId: "s1", crew: captain },
      { type: "delta", conversationId: CID, streamId: "s1", text: "Asking Galley" },
      { type: "stream_end", conversationId: CID, streamId: "s1" },
      { type: "handoff", conversationId: CID, from: captain, to: galley, task: "plan dinner" },
      { type: "stream_start", conversationId: CID, streamId: "s2", crew: galley },
      { type: "delta", conversationId: CID, streamId: "s2", text: "Pasta" },
      {
        type: "message",
        conversationId: CID,
        message: crewMessage("m1", captain, "Asking Galley"),
      },
    ]);
    expect(s.items.map((i) => i.kind)).toEqual(["message", "handoff", "stream"]);
    expect(s.items[0]?.key).toBe("m:m1");
  });

  it("drops the live hand-off line when the persisted reply carries its own", () => {
    const s = run([
      { type: "handoff", conversationId: CID, from: captain, to: galley, task: "plan dinner" },
      { type: "stream_start", conversationId: CID, streamId: "s2", crew: galley },
      { type: "stream_end", conversationId: CID, streamId: "s2" },
      {
        type: "message",
        conversationId: CID,
        message: crewMessage("m2", galley, "Pasta", {
          handoff: { from: captain, to: galley, task: "plan dinner" },
        }),
      },
    ]);
    expect(s.items.map((i) => i.key)).toEqual(["m:m2"]);
  });

  it("dedupes messages already loaded and keeps live items after a load", () => {
    let s = timelineReducer(initialTimeline, { type: "open", conversationId: CID });
    s = run(
      [{ type: "message", conversationId: CID, message: crewMessage("m1", captain, "hi") }],
      s,
    );
    s = timelineReducer(s, {
      type: "loaded",
      conversationId: CID,
      messages: [crewMessage("m0", captain, "older"), crewMessage("m1", captain, "hi")],
    });
    expect(s.items.map((i) => i.key)).toEqual(["m:m0", "m:m1"]);
    s = run(
      [{ type: "message", conversationId: CID, message: crewMessage("m1", captain, "hi") }],
      s,
    );
    expect(s.items).toHaveLength(2);
  });

  it("marks open streams done when the conversation goes idle", () => {
    const s = run([
      { type: "status", conversationId: CID, busy: true },
      { type: "stream_start", conversationId: CID, streamId: "s1", crew: captain },
      { type: "delta", conversationId: CID, streamId: "s1", text: "Half a reply" },
      { type: "stream_start", conversationId: CID, streamId: "s2", crew: galley },
      { type: "status", conversationId: CID, busy: false },
    ]);
    expect(s.busy).toBe(false);
    // The stream with text stays, finished; the one that never said anything goes.
    expect(s.items).toHaveLength(1);
    expect(s.items[0]?.kind === "stream" && s.items[0].done).toBe(true);
  });

  it("drops a stream that ends without text instead of leaving an empty box", () => {
    // The Captain hands off before writing anything, then answers after Galley.
    const s = run([
      { type: "stream_start", conversationId: CID, streamId: "s1", crew: captain },
      { type: "stream_end", conversationId: CID, streamId: "s1" },
      { type: "handoff", conversationId: CID, from: captain, to: galley, task: "plan dinner" },
      { type: "stream_start", conversationId: CID, streamId: "s2", crew: galley },
      { type: "delta", conversationId: CID, streamId: "s2", text: "Pasta" },
      { type: "stream_end", conversationId: CID, streamId: "s2" },
      { type: "message", conversationId: CID, message: crewMessage("m2", galley, "Pasta") },
      { type: "stream_start", conversationId: CID, streamId: "s3", crew: captain },
      { type: "delta", conversationId: CID, streamId: "s3", text: "Galley says pasta" },
      { type: "stream_end", conversationId: CID, streamId: "s3" },
      {
        type: "message",
        conversationId: CID,
        message: crewMessage("m3", captain, "Galley says pasta"),
      },
    ]);
    expect(s.items.map((i) => i.key)).toEqual(["h:1", "m:m2", "m:m3"]);
  });

  it("records errors for this conversation and global ones", () => {
    expect(run([{ type: "error", message: "boom" }]).error).toBe("boom");
    expect(run([{ type: "error", conversationId: "other", message: "x" }]).error).toBeNull();
    const failed = run([{ type: "error", message: "OpenAI is having trouble", detail: "520 {}" }]);
    expect(failed.errorDetail).toBe("520 {}");
    expect(timelineReducer(failed, { type: "dismissError" }).errorDetail).toBeNull();
  });

  it("catches up with a reply that kept going while the page was closed", () => {
    let s = timelineReducer(initialTimeline, { type: "open", conversationId: CID });
    s = timelineReducer(s, {
      type: "loaded",
      conversationId: CID,
      messages: [crewMessage("m0", captain, "older")],
    });
    s = run(
      [
        {
          type: "live",
          conversationId: CID,
          busy: true,
          items: [
            {
              kind: "handoff",
              from: captain,
              to: galley,
              task: "Plan dinner",
            },
            {
              kind: "stream",
              streamId: "s1",
              crew: galley,
              text: "Tuesday: ",
              tools: [{ id: "t1", name: "web_search", summary: "", running: true, isError: false }],
            },
          ],
        },
        // Later deltas add to what was already written.
        { type: "delta", conversationId: CID, streamId: "s1", text: "curry" },
      ],
      s,
    );
    expect(s.busy).toBe(true);
    expect(s.items.map((i) => i.kind)).toEqual(["message", "handoff", "stream"]);
    const stream = s.items[2];
    expect(stream?.kind === "stream" && stream.text).toBe("Tuesday: curry");
    expect(stream?.kind === "stream" && stream.tools[0]?.running).toBe(true);

    // A second catch-up (another reconnect) changes nothing that is already there.
    const again = run(
      [
        {
          type: "live",
          conversationId: CID,
          busy: true,
          items: [
            { kind: "handoff", from: captain, to: galley, task: "Plan dinner" },
            { kind: "stream", streamId: "s1", crew: galley, text: "Tuesday: curry", tools: [] },
          ],
        },
      ],
      s,
    );
    expect(again.items.map((i) => i.key)).toEqual(s.items.map((i) => i.key));
  });

  it("drops bubbles the server finished while the page was away", () => {
    let s = run([
      { type: "status", conversationId: CID, busy: true },
      { type: "stream_start", conversationId: CID, streamId: "s1", crew: captain },
      { type: "delta", conversationId: CID, streamId: "s1", text: "Half a rep" },
    ]);
    // The socket dropped; the turn ended and its reply was saved meanwhile. The reload has it.
    s = timelineReducer(s, {
      type: "loaded",
      conversationId: CID,
      messages: [crewMessage("m1", captain, "Done.")],
    });
    expect(s.items).toHaveLength(2);
    s = run([{ type: "live", conversationId: CID, busy: false, items: [] }], s);
    expect(s.busy).toBe(false);
    expect(s.items.map((i) => i.key)).toEqual(["m:m1"]);
  });
});

describe("paged loading", () => {
  const at = (id: string, createdAt: string): MessageDto => ({
    id,
    conversationId: "c",
    role: "user",
    content: id,
    author: { kind: "user", id: "u", name: "U" },
    meta: null,
    createdAt,
  });
  const ids = (s: ReturnType<typeof timelineReducer>) =>
    s.items.flatMap((it) => (it.kind === "message" ? [it.message.id] : []));

  it("adds an older page above, and keeps it through a reload of the newest page", () => {
    let s = timelineReducer(initialTimeline, { type: "open", conversationId: "c" });
    const newest = [at("m3", "2026-01-03T00:00:00Z"), at("m4", "2026-01-04T00:00:00Z")];
    s = timelineReducer(s, { type: "loaded", conversationId: "c", messages: newest });
    s = timelineReducer(s, {
      type: "earlier",
      conversationId: "c",
      messages: [
        at("m1", "2026-01-01T00:00:00Z"),
        at("m2", "2026-01-02T00:00:00Z"),
        newest[0] as MessageDto,
      ],
    });
    expect(ids(s)).toEqual(["m1", "m2", "m3", "m4"]);
    s = timelineReducer(s, {
      type: "loaded",
      conversationId: "c",
      messages: [...newest, at("m5", "2026-01-05T00:00:00Z")],
    });
    expect(ids(s)).toEqual(["m1", "m2", "m3", "m4", "m5"]);
  });
});

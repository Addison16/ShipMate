import { describe, expect, it } from "vitest";
import { displayedRate, emptySpeed, speedText, updateSpeed } from "./reply-speed.js";

const crew = { slug: "captain", name: "Captain" };
const ids = { conversationId: "chat", streamId: "a" };
const start = { type: "stream_start", ...ids, crew } as const;
const rate = { tokensPerSecond: 52, exact: false };
const sample = { type: "reply_speed", ...ids, rate } as const;
const end = { type: "stream_end", ...ids } as const;
const average = { tokensPerSecond: 35.3, exact: true };

describe("reply speed in the chat header", () => {
  it("replaces the last number while waiting, then follows live changes and the measured average", () => {
    const waiting = updateSpeed({ ...emptySpeed, last: average }, start);
    expect(displayedRate(waiting)).toBeNull();
    const active = updateSpeed(waiting, sample);
    expect(displayedRate(active)).toEqual(rate);
    const paused = updateSpeed(active, { ...sample, rate: { tokensPerSecond: 0, exact: true } });
    expect(displayedRate(paused)?.tokensPerSecond).toBe(0);
    const done = updateSpeed(paused, { ...end, average });
    expect(displayedRate(done)).toEqual(average);
    expect(updateSpeed(done, sample)).toBe(done);
  });

  it("keeps the active stream visible when another helper pauses or finishes", () => {
    const active = updateSpeed(updateSpeed(emptySpeed, start), sample);
    const helper = updateSpeed(active, { ...start, streamId: "b" });
    const paused = updateSpeed(helper, {
      ...sample,
      streamId: "b",
      rate: { tokensPerSecond: 0, exact: true },
    });
    expect(displayedRate(paused)).toEqual(rate);
    const finished = updateSpeed(paused, { ...end, streamId: "b", average });
    expect(displayedRate(finished)).toEqual(rate);
    expect(displayedRate(updateSpeed(finished, { ...end, average: rate }))).toEqual(rate);
  });

  it("restores the current reading on reconnect and clears orphaned streams on stop", () => {
    const joined = updateSpeed(emptySpeed, {
      type: "live",
      conversationId: "chat",
      busy: true,
      items: [{ kind: "stream", streamId: "a", crew, text: "", tools: [], rate }],
    });
    expect(displayedRate(joined)).toEqual(rate);
    const stopped = updateSpeed(joined, { type: "status", conversationId: "chat", busy: false });
    expect(displayedRate(stopped)).toBeNull();
    expect(displayedRate(updateSpeed(updateSpeed(emptySpeed, start), end))).toBeNull();
  });
});

describe("speedText", () => {
  it("keeps one decimal only for slow speeds", () => {
    expect(speedText(42.37)).toBe("42");
    expect(speedText(7.25)).toBe("7.3");
    expect(speedText(0.42)).toBe("0.4");
  });
});

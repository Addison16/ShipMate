import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveReplySpeed, ReplySpeed } from "./reply-speed.js";

describe("ReplySpeed", () => {
  it("counts output tokens over the time from the first piece to the end", () => {
    const s = new ReplySpeed();
    s.piece(1000);
    s.piece(1500);
    s.end(3000, { output: 100 });
    expect(s.result()).toEqual({ tokensPerSecond: 50, tokens: 100, ms: 2000 });
  });

  it("leaves out waiting before a call and tool time between calls", () => {
    const s = new ReplySpeed();
    s.piece(5000);
    s.end(6000, { output: 40 });
    // a tool runs from 6000 to 20000
    s.piece(20_000);
    s.end(21_000, { output: 60 });
    expect(s.result()?.tokensPerSecond).toBe(50);
  });

  it("leaves out hidden thinking tokens but keeps streamed thinking", () => {
    const hidden = new ReplySpeed();
    hidden.piece(0);
    hidden.end(1000, { output: 1050, reasoning: 1000 });
    expect(hidden.result()?.tokens).toBe(50);

    const shown = new ReplySpeed();
    shown.piece(0, true);
    shown.end(1000, { output: 1050, reasoning: 1000 });
    expect(shown.result()?.tokens).toBe(1050);
  });

  it("says nothing for a reply that came back in one piece or too short", () => {
    const s = new ReplySpeed();
    s.end(1000, { output: 300 });
    expect(s.result()).toBeNull();
    s.piece(0);
    s.end(100, { output: 3 });
    expect(s.result()).toBeNull();
  });
});

describe("live reply speed", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("updates up to four times per second and follows a change in rate instead of averaging the whole reply", () => {
    const send = vi.fn();
    const live = new LiveReplySpeed(send);
    for (let t = 0; t <= 2000; t += 50) live.piece(t, 10);
    expect(send).toHaveBeenCalledTimes(8);
    expect(send).toHaveBeenLastCalledWith({ tokensPerSecond: 50, exact: false });
    for (let t = 2050; t <= 3000; t += 50) live.piece(t, 2);
    expect(send).toHaveBeenLastCalledWith({ tokensPerSecond: 10, exact: false });
    expect(live.finish()).toEqual({ tokensPerSecond: 36.7, exact: false });
  });

  it("uses increasing provider counters, ignoring a single final total and unstreamed reasoning", () => {
    const counted = new ReplySpeed();
    const send = vi.fn();
    const live = new LiveReplySpeed(send);
    live.piece(0, 4, counted.piece(0, false, { output: 60, reasoning: 50 }));
    live.piece(500, 20, counted.piece(500, false, { output: 100, reasoning: 60 }));
    expect(send).toHaveBeenLastCalledWith({ tokensPerSecond: 60, exact: true });
    live.pause();
    live.piece(1000, 4);
    live.piece(1250, 20, 1000);
    expect(send).toHaveBeenLastCalledWith({ tokensPerSecond: 20, exact: false });
    live.finish();
  });

  it("goes idle even with no incoming events, restarts after a tool, and cancels its timer on close", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const live = new LiveReplySpeed(send);
    live.piece(0, 20);
    live.piece(500, 100);
    vi.advanceTimersByTime(900);
    live.piece(1400, 180);
    vi.advanceTimersByTime(999);
    expect(send).toHaveBeenLastCalledWith({ tokensPerSecond: 50, exact: false });
    vi.advanceTimersByTime(1);
    expect(send).toHaveBeenLastCalledWith({ tokensPerSecond: 0, exact: true });
    live.piece(3000, 20);
    live.piece(3500, 100);
    live.pause();
    expect(send).toHaveBeenLastCalledWith({ tokensPerSecond: 0, exact: true });
    live.piece(9000, 20);
    live.piece(9500, 100);
    expect(send).toHaveBeenLastCalledWith({ tokensPerSecond: 50, exact: false });
    expect(live.finish()).toEqual({ tokensPerSecond: 50, exact: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("avoids fictional rates for a single message, whole blocks or an instantaneous burst", () => {
    const send = vi.fn();
    const live = new LiveReplySpeed(send);
    live.piece(0, 4);
    live.piece(0, 3);
    live.piece(50, 0);
    live.piece(1000, 2000);
    live.piece(2000, 2000);
    expect(send).not.toHaveBeenCalled();
    expect(live.finish()).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { ReplySpeed } from "./reply-speed.js";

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

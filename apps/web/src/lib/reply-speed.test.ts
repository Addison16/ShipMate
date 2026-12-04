import { describe, expect, it } from "vitest";
import { SpeedEstimate, speedText } from "./reply-speed.js";

describe("SpeedEstimate", () => {
  it("guesses tokens a second from steady text", () => {
    const s = new SpeedEstimate();
    // 20 letters (5 tokens) every 100 ms = 50 tokens a second
    for (let t = 0; t <= 2000; t += 100) s.add("x".repeat(20), t);
    expect(s.value()).toBe(50);
  });

  it("leaves out pauses such as a tool running", () => {
    const s = new SpeedEstimate();
    for (let t = 0; t <= 1000; t += 100) s.add("x".repeat(20), t);
    for (let t = 9000; t <= 10_000; t += 100) s.add("x".repeat(20), t);
    expect(s.value()).toBe(50);
  });

  it("waits for enough text and gives up on whole blocks", () => {
    const s = new SpeedEstimate();
    s.add("Hi", 0);
    s.add(" there", 50);
    expect(s.value()).toBeNull();

    const blocks = new SpeedEstimate();
    for (let t = 0; t <= 2000; t += 100) blocks.add("x".repeat(20), t);
    blocks.add("y".repeat(2000), 2100);
    expect(blocks.value()).toBeNull();
  });
});

describe("speedText", () => {
  it("keeps one decimal only for slow speeds", () => {
    expect(speedText(42.37)).toBe("42");
    expect(speedText(7.25)).toBe("7.3");
    expect(speedText(0.42)).toBe("0.4");
  });
});

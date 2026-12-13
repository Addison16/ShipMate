import { describe, expect, it, vi } from "vitest";
import { AppAgentQueue, buildWithAgents } from "./app-agents.js";

const base = [
  "```html",
  "<html><title>Stars</title><button>Play</button><script>let score=0</script></html>",
  "```",
  '<features>["score panel","restart button","keyboard controls","sound effects","levels","animation"]</features>',
].join("\n");
const request = "Build a game";
const notes = "Keep play and restart controls together.";
function fixture(limit: number, slots?: number) {
  const controller = new AbortController();
  const stats = {
    peak: 0,
    active: 0,
    started: [] as string[],
    history: [] as number[],
    busy: false,
  };
  const progress = vi.fn(() => vi.fn());
  const complete = vi.fn(async (_instruction: string, data: string) => {
    const input = JSON.parse(data);
    expect(input).toMatchObject({ request, notes });
    if (!input.task) return base;
    expect(input.base).toContain("<title>Stars</title>");
    stats.started.push(input.task);
    stats.history.push(input.priorChanges.length);
    stats.active++;
    stats.peak = Math.max(stats.active, stats.peak);
    await new Promise((r) => setTimeout(r, 3));
    stats.active--;
    if (stats.busy && input.task === "restart button") {
      stats.busy = false;
      throw new Error("503 no free slots");
    }
    return `draft for ${input.task}`;
  });
  return {
    controller,
    stats,
    host: { limit, slots, progress, signal: controller.signal, contextWindow: 32768, complete },
  };
}

describe("local app agents", () => {
  it("finishes the base first, then passes completed work forward one agent at a time", async () => {
    const { stats, host } = fixture(1);
    const result = await buildWithAgents(request, notes, host);
    expect(stats.peak).toBe(1);
    expect(stats.history).toEqual([0, 1, 2, 3, 4, 5]);
    expect(result).toContain("draft for animation");
    expect(host.complete).toHaveBeenCalledTimes(7);
  });
  it.each([
    [6, undefined, 6],
    [6, 2, 2],
    [6, 1, 1],
    [3, 8, 3],
    [99, 8, 6],
  ] as const)("respects requested %s and reported %s slots", async (limit, slots, expected) => {
    const { stats, host } = fixture(limit, slots);
    const result = await buildWithAgents(request, notes, host);
    expect(stats.peak).toBe(expected);
    expect(stats.started).toHaveLength(6);
    expect(result).toContain("draft for keyboard controls");
    if (expected > 1) expect(stats.history).toEqual([0, 0, 0, 0, 0, 0]);
  });
  it("drains concurrent jobs and retries only the rejected feature once, then continues serially", async () => {
    const { stats, host } = fixture(3);
    stats.busy = true;
    const result = await buildWithAgents(request, notes, host);
    expect(stats.started).toEqual([
      "score panel",
      "restart button",
      "keyboard controls",
      "restart button",
      "sound effects",
      "levels",
      "animation",
    ]);
    expect(stats.history).toEqual([0, 0, 0, 2, 3, 4, 5]);
    expect(result).toContain("draft for restart button");
  });
  it("skips disabled or undersized models and never fans out from a broken base", async () => {
    const { host } = fixture(0);
    expect(await buildWithAgents(request, notes, host)).toBeUndefined();
    await buildWithAgents(request, notes, { ...host, limit: 6, contextWindow: 4096 });
    expect(host.complete).not.toHaveBeenCalled();
    host.complete.mockResolvedValueOnce(base.replace("score=0", "score=;"));
    expect(await buildWithAgents(request, notes, { ...host, limit: 6 })).toBeUndefined();
    expect(host.complete).toHaveBeenCalledTimes(1);
  });
  it("does not schedule more work after stop", async () => {
    const { host, controller } = fixture(1);
    host.complete.mockResolvedValueOnce(base).mockImplementationOnce(async () => {
      controller.abort();
      return "partial";
    });
    expect(await buildWithAgents(request, notes, host)).toBeUndefined();
    expect(host.complete).toHaveBeenCalledTimes(2);
  });
  it("queues other chats on one model and releases cancelled waiters without overlapping", async () => {
    const queue = new AppAgentQueue();
    const signal = new AbortController().signal;
    const wait = new AbortController();
    const calls: string[] = [];
    let finish = () => {};
    const first = queue.run("local", signal, async () => {
      calls.push("first");
      await new Promise<void>((r) => {
        finish = r;
      });
      return "start";
    });
    const second = queue.run("local", wait.signal, async () => {
      calls.push("cancelled");
      return "never";
    });
    const third = queue.run("local", signal, async () => {
      calls.push("third");
      return "end";
    });
    wait.abort();
    expect(await second).toBeUndefined();
    expect(calls).toEqual(["first"]);
    finish();
    expect(await Promise.all([first, third])).toEqual(["start", "end"]);
    expect(calls).toEqual(["first", "third"]);
  });
});

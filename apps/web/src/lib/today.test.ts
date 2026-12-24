import type { ServerDetail, TaskDto, WatchDto } from "@shipmate/core";
import { describe, expect, it } from "vitest";
import { plainStart, serverAlerts, todayResults } from "./today.js";

const now = Date.parse("2026-12-24T18:00:00Z");
const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();

const watch = (id: string, owner: string, run: object | null) =>
  ({
    id,
    name: id,
    crewSlug: "galley",
    owner: { id: owner, name: owner },
    lastRun: run && { id: `run-${id}`, conversationId: null, output: null, error: null, ...run },
  }) as unknown as WatchDto;
const task = (id: string, status: string, finishedAt: string | null) =>
  ({
    id,
    title: id,
    status,
    finishedAt,
    crew: { slug: "galley", name: "Galley" },
    conversationId: `chat-${id}`,
    resultPreview: "Done",
    error: "It broke",
  }) as unknown as TaskDto;

describe("today", () => {
  it("lists my results of the last day, newest first, with what went wrong", () => {
    const results = todayResults(
      [
        watch("brief", "me", {
          status: "succeeded",
          finishedAt: at(3),
          output: "## Morning\n\n- **Rain** at noon",
          conversationId: "c1",
        }),
        watch("old", "me", { status: "succeeded", finishedAt: at(30), output: "x" }),
        watch("theirs", "you", { status: "succeeded", finishedAt: at(1), output: "x" }),
        watch("busy", "me", { status: "running", finishedAt: null }),
        watch("broken", "me", { status: "failed", finishedAt: at(5), error: "No model" }),
        watch("never", "me", null),
      ],
      [
        task("done", "done", at(1)),
        task("open", "running", null),
        task("stopped", "stopped", at(1)),
        task("failed", "failed", at(4)),
      ],
      "me",
      now,
    );
    expect(results.map((r) => [r.title, r.failed, r.text, r.path])).toEqual([
      ["done", false, "Done", "/bridge/chat-done"],
      ["brief", false, "Morning · Rain at noon", "/bridge/c1"],
      ["failed", true, "It broke", "/bridge/chat-failed"],
      ["broken", true, "No model", "/watches/broken"],
    ]);
  });

  it("keeps the words of a reply and drops its marks", () => {
    expect(plainStart("| Day | Dinner |\n| --- | --- |\n| Mon | Tacos |")).toBe(
      "Day Dinner · Mon Tacos",
    );
    expect(plainStart("See [the *plan*](https://x.y) `now`\n```ts\ncode\n```\n1. One")).toBe(
      "See the *plan* now · One",
    );
    expect(plainStart("word ".repeat(100), 20)).toBe("word word word word…");
  });

  it("puts critical server alerts first and only says an offline server is silent", () => {
    const finding = (code: string, severity: string) => ({
      code,
      severity,
      target: "server",
      title: code,
      evidence: "",
      advice: "",
    });
    const hosts = [
      {
        id: "a",
        name: "Tower",
        online: true,
        lastSeen: at(0),
        findings: [
          finding("disk", "warning"),
          finding("note", "info"),
          finding("array", "critical"),
        ],
      },
      {
        id: "b",
        name: "NAS",
        online: false,
        lastSeen: at(9),
        findings: [finding("x", "critical")],
      },
      { id: "c", name: "New", online: false, lastSeen: null, findings: [] },
    ] as unknown as ServerDetail[];
    expect(serverAlerts(hosts).map((a) => `${a.host}: ${a.title}`)).toEqual([
      "Tower: array",
      "NAS: Not reporting",
      "Tower: disk",
    ]);
  });
});

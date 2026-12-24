import type { MessageDto } from "@shipmate/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TimelineItem } from "../lib/timeline.js";
import { TimelineView } from "./Timeline.js";

vi.mock("../auth.js", async (original) => ({
  ...(await original<object>()),
  useAuth: () => ({ user: null }),
  useUser: () => ({ id: "me", name: "Sam", role: "owner", preferences: {} }),
}));
vi.mock("./Voice.js", () => ({ ListenButton: () => null }));

function message(id: string, author: MessageDto["author"]): TimelineItem {
  return {
    kind: "message",
    key: id,
    message: { id, author, content: id, createdAt: "2026-12-24T12:00:00.000Z" } as MessageDto,
  };
}

describe("message buttons", () => {
  it("stay in view only on the newest message from each side", () => {
    const me: MessageDto["author"] = { kind: "user", id: "me", name: "Sam" };
    const agent: MessageDto["author"] = { kind: "crew", slug: "assistant", name: "Assistant" };
    const html = renderToStaticMarkup(
      <TimelineView
        selfId="me"
        items={[
          message("one", me),
          message("two", agent),
          message("three", me),
          message("four", agent),
        ]}
      />,
    );
    const rows = html.split("group/msg flex").slice(1);
    expect(rows.map((row) => row.includes("pointer-events-none opacity-0"))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    // Hidden buttons are still there for a keyboard, which shows them on focus.
    expect(rows.every((row) => row.includes("Copy"))).toBe(true);
  });
});

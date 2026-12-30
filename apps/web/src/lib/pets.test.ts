import type { CrewDto, MessageDto, PetDto, ServerEvent } from "@shipmate/core";
import { describe, expect, it } from "vitest";
import { dockPets, MAX_DOCK_PETS, petBuildPrompt, petPhase, petPreview } from "./pets.js";
import { initialTimeline, type TimelineItem, timelineReducer } from "./timeline.js";

function member(slug: string, pet: PetDto | null, captain = false): CrewDto {
  return {
    slug,
    name: slug[0]?.toUpperCase() + slug.slice(1),
    role: "role",
    model: "default",
    captain,
    backend: "opencode",
    visibility: "shared",
    status: "active",
    tools: [],
    mcp: [],
    skills: [],
    avatar: null,
    pet,
  };
}
const pet = (name: string, shown = true): PetDto => ({ name, shown, url: `/api/crew/x/pet?v=1` });

function message(id: string, slug: string, meta: MessageDto["meta"] = null): TimelineItem {
  return {
    kind: "message",
    key: id,
    message: {
      id,
      conversationId: "c",
      role: "assistant",
      content: "hi",
      author: { kind: "crew", slug, name: slug },
      meta,
      createdAt: "2026-10-14T00:00:00.000Z",
    },
  };
}

describe("dockPets", () => {
  const captain = member("captain", pet("Pip"), true);
  const galley = member("galley", pet("Biscuit"));
  const purser = member("purser", null);
  const crew = [captain, galley, purser];

  it("shows the host's pet in a fresh chat, and none when it has no pet or it is hidden", () => {
    expect(dockPets([], crew, captain)).toEqual([
      { slug: "captain", crewName: "Captain", pet: captain.pet, working: false },
    ]);
    expect(dockPets([], crew, purser)).toEqual([]);
    const hidden = member("captain", pet("Pip", false), true);
    expect(dockPets([], [hidden], hidden)).toEqual([]);
  });

  function stream(slug: string, key = slug): Extract<TimelineItem, { kind: "stream" }> {
    return {
      kind: "stream",
      key,
      streamId: key,
      crew: { slug, name: slug },
      text: "Hi",
      tools: [],
      done: false,
    };
  }

  it("ignores saved replies, old handoffs and finished streams, even after starting fresh", () => {
    const items: TimelineItem[] = [
      message("1", "captain"),
      { kind: "handoff", key: "h", from: captain, to: galley, task: "plan meals" },
      message("2", "galley"),
      { ...stream("galley"), done: true },
    ];
    expect(dockPets(items, crew, captain)).toEqual(dockPets([], crew, captain));
    items.push(message("3", "captain", { sessionReset: true }));
    expect(dockPets(items, crew, galley)).toEqual(dockPets([], crew, galley));
    expect(dockPets(items, crew, purser)).toEqual([]);
    expect(dockPets(items, crew, null)).toEqual([]);
  });

  it("removes a helper on stop, reconnect or chat switch and ignores late events", () => {
    const conversationId = "c";
    const chat = timelineReducer(initialTimeline, { type: "open", conversationId });
    const event = { type: "stream_start", conversationId, crew: galley, streamId: "s" } as const;
    const live = timelineReducer(chat, { type: "event", event });
    expect(dockPets(live.items, crew, captain).map((p) => [p.slug, p.working])).toEqual([
      ["galley", true],
      ["captain", false],
    ]);
    for (const end of [
      { type: "stream_end", conversationId, streamId: "s" },
      { type: "status", conversationId, busy: false },
      { type: "live", conversationId, busy: false, items: [] },
    ] satisfies ServerEvent[]) {
      const done = timelineReducer(live, { type: "event", event: end });
      expect(dockPets(done.items, crew, captain)).toEqual(dockPets([], crew, captain));
    }
    const next = timelineReducer(live, { type: "open", conversationId: "other" });
    const late = timelineReducer(next, { type: "event", event });
    expect(dockPets(late.items, crew, captain)).toEqual(dockPets([], crew, captain));
  });

  it("shows each working pet once and keeps a place for the host", () => {
    const many = ["a", "b", "c", "d", "e"].map((s) => member(s, pet(s)));
    const items = many.map((m) => stream(m.slug));
    items.push(stream("e", "again"));
    expect(dockPets(items, many, null).map((p) => p.slug)).toEqual(["e", "d", "c"]);
    const pets = dockPets([stream("captain"), ...items], [...crew, ...many], captain);
    expect(pets).toHaveLength(MAX_DOCK_PETS);
    expect(pets.map((p) => p.slug)).toEqual(["e", "d", "captain"]);
    expect(pets.every((p) => p.working)).toBe(true);
  });
});

describe("petPreview", () => {
  it("reads a well-formed preview and ignores anything else", () => {
    const meta = {
      petPreview: {
        crew: { slug: "galley", name: "Galley" },
        name: "Biscuit",
        url: "/api/crew/galley/pet?draft=abc",
      },
    };
    const it0 = message("1", "x", meta) as Extract<TimelineItem, { kind: "message" }>;
    expect(petPreview(it0.message)).toEqual(meta.petPreview);
    const outside = message("2", "x", {
      petPreview: { ...meta.petPreview, url: "https://evil.example/x.png" },
    }) as Extract<TimelineItem, { kind: "message" }>;
    expect(petPreview(outside.message)).toBeNull();
    const none = message("3", "x") as Extract<TimelineItem, { kind: "message" }>;
    expect(petPreview(none.message)).toBeNull();
  });
});

describe("helpers", () => {
  it("words the build request and spreads pets' timing", () => {
    expect(petBuildPrompt("Galley", false)).toBe("Let's make a pet for Galley!");
    expect(petBuildPrompt("Galley", true)).toBe("Let's make a new pet for Galley.");
    expect(petPhase("Biscuit")).toBe(petPhase("Biscuit"));
    expect(petPhase("Biscuit")).toBeGreaterThanOrEqual(0);
    expect(petPhase("Biscuit")).toBeLessThan(1);
  });
});

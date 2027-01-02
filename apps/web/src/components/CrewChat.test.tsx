import type { CrewDto } from "@shipmate/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatLanding, CrewPicker, CrewStrip, startNewChat } from "./CrewChat.js";

const member = (name: string, captain = false): CrewDto => ({
  slug: name.toLowerCase(),
  name,
  captain,
  role: "Helper",
  model: "local/shared",
  backend: "opencode",
  status: "active",
  visibility: "shared",
  tools: [],
  skills: [],
  mcp: [],
  pet: null,
  avatar: null,
});

const captain = member("Skipper", true);
const galley = member("Galley");
const bosun = member("Bosun");

afterEach(() => vi.unstubAllGlobals());

describe("New chat", () => {
  it("offers the coordinator and both agents on the same model in every chooser", () => {
    const props = { crew: [captain, galley, bosun], opening: null, onPick: vi.fn() };
    for (const view of [
      <ChatLanding key="cards" {...props} />,
      <CrewStrip key="phone" {...props} />,
      <CrewPicker key="picker" {...props} open onClose={vi.fn()} error={null} />,
    ]) {
      const html = renderToStaticMarkup(view);
      for (const agent of props.crew) expect(html).toContain(agent.name);
      expect(html).not.toMatch(/continue chat|keeps one chat/i);
    }
    expect(props.onPick).not.toHaveBeenCalled();
  });

  it("requests a new ID for each choice and navigates to the returned chat", async () => {
    const requests: unknown[] = [];
    vi.stubGlobal("window", { location: { hash: "/bridge/previous" } });
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      requests.push([path, init.method, JSON.parse(String(init.body))]);
      return Response.json({ conversation: { id: `chat-${requests.length}` } });
    });
    const created = vi.fn();
    for (const target of [galley, galley, bosun, captain, "private"] as const) {
      await startNewChat(target, created);
      const id = `chat-${requests.length}`;
      expect(created).toHaveBeenLastCalledWith({ id });
      expect(window.location.hash).toBe(`/bridge/${id}`);
    }
    expect(requests).toEqual(
      [
        { kind: "direct", crewSlug: "galley", reuse: false },
        { kind: "direct", crewSlug: "galley", reuse: false },
        { kind: "direct", crewSlug: "bosun", reuse: false },
        { kind: "bridge" },
        { kind: "bridge", private: true },
      ].map((body) => ["/api/conversations", "POST", body]),
    );
  });

  it("leaves the existing chat alone if creation fails", async () => {
    vi.stubGlobal("window", { location: { hash: "/bridge/previous" } });
    vi.stubGlobal("fetch", async () => Response.json({ error: "Unavailable" }, { status: 503 }));
    const created = vi.fn();
    await expect(startNewChat(galley, created)).rejects.toThrow("Unavailable");
    expect(created).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("/bridge/previous");
  });
});

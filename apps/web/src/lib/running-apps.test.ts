import { describe, expect, it } from "vitest";
import type { ChatApp } from "./chat-apps.js";
import { runningId, withApp } from "./running-apps.js";

const app = (title: string, text = "v1"): ChatApp => ({
  key: title.toLowerCase(),
  title,
  flavor: "html",
  lang: "html",
  text,
});

describe("running apps", () => {
  it("leaves an app that is already going as it is", () => {
    const one = withApp([], "chat-a", app("Timer"), 4);
    expect(one).toHaveLength(1);
    // Opening the same version again must not restart it.
    expect(withApp(one, "chat-a", app("Timer"), 4)).toBe(one);
  });

  it("replaces an app with another version of it, as a new run", () => {
    const one = withApp([], "chat-a", app("Timer"), 4);
    const two = withApp(one, "chat-a", app("Timer", "v2"), 4);
    expect(two).toHaveLength(1);
    expect(two[0]?.app.text).toBe("v2");
    expect(two[0]?.run).not.toBe(one[0]?.run);
  });

  it("keeps the same app apart in different chats", () => {
    const list = withApp(withApp([], "chat-a", app("Timer"), 4), "chat-b", app("Timer"), 4);
    expect(list.map((r) => r.id)).toEqual([
      runningId("chat-a", "timer"),
      runningId("chat-b", "timer"),
    ]);
  });

  it("stops the app started longest ago when one too many is opened", () => {
    let list = withApp([], "c", app("One"), 2);
    list = withApp(list, "c", app("Two"), 2);
    list = withApp(list, "c", app("Three"), 2);
    expect(list.map((r) => r.app.title)).toEqual(["Two", "Three"]);
  });
});

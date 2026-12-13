import type { LiveToolDto } from "@shipmate/core";
import { describe, expect, it } from "vitest";
import { replyActivity, routeLabel, savedRoute, toolActivity } from "./reply-activity.js";

const chip = (name: string, running = true): LiveToolDto => ({
  name,
  running,
  id: name,
  summary: "private input",
  isError: false,
});

describe("the live reply status", () => {
  it("names actual operations even with a partial reply, never the inputs", () => {
    expect(replyActivity([], { phase: "memory" }, "")).toBe("Checking memory");
    expect(replyActivity([chip("recall")], undefined, "Hi")).toBe("Checking memory");
    expect(toolActivity("mcp__shipmate__remember")).toBe("Saving to memory");
    expect(toolActivity("mcp_shipmate_forget")).toBe("Removing a memory");
    expect(toolActivity("mcp__drive__list_files")).toBe("Using List files");
    expect(
      replyActivity([chip("search_web"), chip("read_document")], { phase: "thinking" }, "Hi"),
    ).toBe("Reading a document + 1 more");
    expect(replyActivity([chip("search_web"), chip("read_document", false)], undefined, "Hi")).toBe(
      "Searching the web",
    );
    expect(replyActivity([chip("search_web", false)], { phase: "waiting" }, "Hi")).toBe(
      "Waiting for the model",
    );
  });

  it("distinguishes a draft, review, revision and recheck", () => {
    expect(replyActivity([], { phase: "drafting" }, "")).toBe("Drafting an answer");
    expect(replyActivity([chip("answer_review")], undefined, "")).toBe("Reviewing the answer");
    expect(replyActivity([chip("answer_correction")], undefined, "")).toBe("Revising the answer");
    expect(
      replyActivity([chip("answer_correction", false), chip("answer_review")], undefined, ""),
    ).toBe("Rechecking the revision");
  });

  it("labels app planning, file checks, repair and rechecks", () => {
    expect(toolActivity("local_plan")).toBe("Planning the steps");
    expect(toolActivity("mcp__shipmate__publish_app")).toBe("Building and checking the app");
    expect(toolActivity("app_research")).toBe("Planning app research");
    expect(toolActivity("app_notes")).toBe("Reviewing app references and design");
    expect(toolActivity("app_check")).toBe("Checking the app code");
    expect(toolActivity("app_repair")).toBe("Fixing the app code");
    expect(replyActivity([chip("app_repair", false), chip("app_check")], undefined, "")).toBe(
      "Rechecking the app",
    );
  });

  it("keeps the configured route distinct from the responding model", () => {
    const requested = "openrouter/free";
    expect(routeLabel({ requested }, true)).toBe(requested);
    expect(routeLabel({ requested }, false)).toContain("model not reported");
    expect(routeLabel({ requested, resolved: "example/model:free" }, false)).toBe(
      "example/model:free via openrouter/free",
    );
    expect(routeLabel({ requested: "example/model" }, false)).toBe("example/model");
    expect(savedRoute({ requested, resolved: requested })).toEqual({ requested });
    expect(savedRoute(null)).toBeUndefined();
    expect(savedRoute({ requested: ["not a model"] })).toBeUndefined();
  });
});

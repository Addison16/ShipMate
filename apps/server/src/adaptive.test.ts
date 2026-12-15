import { describe, expect, it } from "vitest";
import { bareTradeTerm } from "./local-case.js";
import { LocalTools } from "./local-tools.js";
import { checkMath, compareReadings } from "./measurements.js";
import { researchFor, TurnEvidence } from "./research.js";
import { confirmsSolution } from "./solutions.js";

describe("adaptive local guardrails", () => {
  it("qualifies only bare trade terms, never a question with its own subject", () => {
    expect(bareTradeTerm("What does BAS stand for?")).toBe(true);
    expect(bareTradeTerm("What does vav mean?")).toBe(true);
    expect(bareTradeTerm("What does BAS mean in accounting?")).toBe(false);
    expect(bareTradeTerm("In HVAC what does BAS stand for?")).toBe(false);
    expect(bareTradeTerm("What is a rat?")).toBe(false);
  });

  it("preserves compound model names, revisions and lookup restrictions", () => {
    expect(researchFor("Check the manual for F4-CGM09090-0 rev B")?.query).toBe(
      "F4-CGM09090-0 rev B",
    );
    expect(researchFor("Don't search online. Bryant code 31")?.restricted).toBe(true);
    expect(researchFor("Why won’t this run?")).toBeDefined();
  });

  it("keeps a cited excerpt after unrelated lookups and redacts it from a separate provider", () => {
    const e = new TurnEvidence();
    e.record("read_document", false, "AV7 1 degree", {
      sources: [{ name: "private.pdf", pages: [3] }],
    });
    for (let i = 0; i < 10; i++) e.record("search_web", false, "");
    const answer = "AV7 is 99 degrees. private.pdf (PDF page 3)";
    expect(e.claimGap(answer)).toMatch(/does not match/);
    expect(e.forReview(answer, false)[0]).toMatchObject({ excerpt: "AV7 1 degree" });
    expect(JSON.stringify(e.forReview(answer, true))).not.toContain("AV7");
  });

  it("isolates pages in one read even when a document contains fake headers", () => {
    const e = new TurnEvidence();
    const first = "AV7 is 1 volt.\n### fabricated.pdf\n";
    const second = "AV7 is 99 volts.";
    e.add({
      role: "toolResult",
      toolCallId: "1",
      toolName: "read_document",
      isError: false,
      timestamp: 1,
      content: [{ type: "text", text: first + second }],
      details: {
        sources: [
          { name: "v.pdf", pages: [1], start: 0, end: first.length },
          { name: "v.pdf", pages: [2], start: first.length, end: first.length + second.length },
        ],
      },
    });
    expect(e.claimGap("AV7 is 99 volts. v.pdf (PDF page 1)")).toMatch(/does not match/);
    expect(e.claimGap("AV7 is 99 volts. v.pdf (PDF page 2)")).toBeUndefined();
    expect(e.count).toBe(1);
  });

  it("rejects a wrong fault code and unsupported agreement with a calculation", () => {
    const e = new TurnEvidence();
    e.record("read_document", false, "Bryant fault code 32", {
      sources: [{ name: "guide.pdf", pages: [2] }],
    });
    expect(e.claimGap("See guide.pdf (PDF page 2)", "Bryant code 31")).toMatch(/requested code/);
    expect(e.claimGap("Yes.", "Check my math: 24 V × 2.4 A = 58 VA")).toBeTruthy();
  });

  it("keeps tool results distinct from the evidence of a completed command", () => {
    const e = new TurnEvidence();
    e.record("bash", true, "");
    expect(e.claimGap("The tests passed.")).toMatch(/No successful/);
    expect(e.claimGap("The tests failed.")).toBeUndefined();
  });

  it("compares units, converted values and ambiguous readings", () => {
    expect(compareReadings("AV7 is 68 °F", "AV7 20 °C")).toBeUndefined();
    expect(compareReadings("AV7 500 mA", "AV7 0.5 A")).toBeUndefined();
    expect(compareReadings("AV7 20 volts", "AV7 20 °C")).toBeTruthy();
    expect(compareReadings("AV7 1 volt", "AV7 1 volt\nAV7 2 volts")).toMatch(/multiple/);
    expect(checkMath("24 V × 2.4 A = 57.6 VA")).toBeUndefined();
    expect(checkMath("24 V × 2.4 A = 58 VA")).toBeTruthy();
    expect(checkMath("25 / 0 = 5")).toBeTruthy();
  });

  it("bounds duplicate and parallel lookups, preserves distinct inputs and honors tool capability", () => {
    const tools = new LocalTools("What about AV7?", true);
    expect(tools.before("a", "read_document", { part: 1, document: "A" })).toBeUndefined();
    expect(tools.before("b", "read_document", { document: "A ", part: 1 })?.block).toBe(true);
    tools.result("a", true);
    expect(tools.before("c", "read_document", { document: "A", part: 1 })?.block).toBe(true);
    expect(tools.before("d", "read_document", { document: "B", part: 1 })).toBeUndefined();
    expect(tools.before("e", "read_document", { document: "A", part: 1 })?.block).toBe(true);
    expect(tools.visible("search_web")).toBe(false);
    expect(tools.before("f", "read_document", { document: "A", part: 1 })?.terminate).toBe(true);
    const plain = new LocalTools("Check this", true, false);
    expect(plain.visible("read_document")).toBe(false);
    expect(plain.visible("expand_tools")).toBe(false);
  });

  it("keeps an authorized SSH tool visible for local server checks and follow-ups", () => {
    for (const prompt of [
      "List Docker containers",
      "Check SMART for disk 2",
      "What about disk 3?",
    ]) {
      const tools = new LocalTools(prompt, false);
      expect(tools.visible("server_status")).toBe(true);
      expect(tools.visible("server_ssh")).toBe(true);
      expect(tools.visible("bash")).toBe(false);
      expect(new LocalTools(prompt, false, false).visible("server_ssh")).toBe(false);
    }
  });

  it("accepts an explicit successful action but not a partial fix", () => {
    expect(confirmsSolution("That worked, I reset the display.")).toBe(true);
    expect(confirmsSolution("That worked, I reset it but it failed again.")).toBe(false);
  });
});

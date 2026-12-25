import type { Db } from "@shipmate/db";
import { messages } from "@shipmate/db";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { identifiers } from "./identifiers.js";
import { browserNavigate, browserRequest, browserSnapshot } from "./local-tools.js";
import { researchFor } from "./research.js";
import { sensitive } from "./solutions.js";

export const planLimits = { min: 2, max: 5, task: 120, check: 100 } as const;
const step = z.object({
  task: z.string().trim().min(1).max(planLimits.task),
  check: z.string().trim().min(1).max(planLimits.check),
});
export const planSchema = z.object({
  steps: z.array(step).min(planLimits.min).max(planLimits.max),
});
type Step = z.infer<typeof step>;
const progress = z
  .array(step.extend({ state: z.enum(["pending", "observed", "failed"]) }))
  .max(planLimits.max);
export type Progress = z.infer<typeof progress>;
export interface LocalCase {
  facts: string[];
  open: Progress;
  equipment: string;
  restricted: boolean;
  browser?: boolean;
}
const reset =
  /\b(?:new|different|another|switch(?:ing)? to)\s+(?:job|unit|equipment|system|controller|project|topic|case|question)\b|\bstart over\b/i;
const follow =
  /^(?:it |that |this |what about|how about|and |still |now |same |is [\d.]|next\b|continue\b|resume\b|finish\b|go on\b|try again\b|retry\b|actually\b|correction\b|no[, ]|i (?:tried|checked|measured|changed)|\d)/i;
const failed = /\b(?:didn['’]t|doesn['’]t|failed|ruled out|no change|still|did not|won['’]t)\b/i;

function recentMessages(db: Db, conversationId: string, limit: number) {
  return db
    .select({
      id: messages.id,
      role: messages.role,
      user: messages.userId,
      content: messages.content,
      meta: messages.meta,
    })
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(desc(messages.createdAt))
    .limit(limit);
}

// Only qualify bare definitions. A field written in the question always wins.
// Keep the set narrow so a trade in a profile cannot turn every acronym into HVAC.
const tradeTerm =
  /^(?:what (?:does |is |is an? )?|define |meaning of |what['’]s (?:an? )?)?(bas|bms|ems|ahu|rtu|vav|vvt|vfd|vrf|vrv|fcu|bacnet|ddc|pid|erv|hrv|oat|dat|sat|rat|cfm|cop|eer|seer)(?: stand for| mean)?[?.!]*$/i;
const controls =
  /\b(?:hvac(?:r)?|building (?:automation|controls)|air handler|rooftop unit|bacnet|niagara|metasys|daikin|vrv|chiller|furnace|ductwork|air conditioning)\b/i;
const unrelated = /\b(?:not (?:in )?(?:an? )?hvac|non[- ]hvac|no longer|instead of|unrelated)\b/i;
const tradeProfile =
  /\b(?:hvac(?:r)?|building automation|building controls|mechanical controls|bas (?:tech(?:nician)?|engineer))\b/i;

export function bareTradeTerm(request: string) {
  const text = request.trim();
  const term = tradeTerm.exec(text)?.[1];
  // Plain words like "sat" and "rat" shouldn't pick a trade silently.
  return (
    !!term &&
    (term === term.toUpperCase() ||
      !/^(?:sat|rat|cop|oat)$/i.test(term) ||
      /(?:stand for| mean)[?.!]*$/i.test(text))
  );
}

/** Supply only a fixed field name to the answering model. No profile text or
 * earlier messages are copied into the question, reviewer or conversation. */
export async function abbreviationField(
  db: Db,
  conversationId: string,
  userId: string,
  current: string,
  notes: () => Promise<string>,
): Promise<"HVAC" | undefined> {
  const recent = await recentMessages(db, conversationId, 10);
  for (const row of recent) {
    if (row.id === current) continue;
    const meta = row.meta as Record<string, unknown> | null;
    if (meta?.sessionReset || meta?.attachments) return;
    if (row.role !== "user") continue;
    const line = row.content.trim().slice(0, 360);
    if (row.user !== userId || reset.test(line) || unrelated.test(line) || sensitive.test(line))
      return;
    if (controls.test(line)) return "HVAC";
    if (!bareTradeTerm(line) && !/^(?:ok|thanks|yes|no|hi)[.!]*$/i.test(line)) return;
  }
  const profile = await notes();
  if (tradeProfile.test(profile) && !unrelated.test(profile)) return "HVAC";
}

export function relevant(request: string) {
  return (
    !reset.test(request) &&
    (follow.test(request) ||
      identifiers(request).points.length > 0 ||
      /\b(?:mode|setpoint|temperature|pressure|reading|same unit|revision)\b/i.test(request))
  );
}

/** Rebuild from this person's recent messages. No second transcript, model
 * guesses, group history or data from before a reset. */
export async function recentCase(
  db: Db,
  conversationId: string,
  userId: string,
  current: string,
  request: string,
) {
  if (!relevant(request)) return;
  const history = await recentMessages(db, conversationId, 18);
  const state: LocalCase = { facts: [], open: [], equipment: "", restricted: false };
  const maker = /\b(?:daikin|aaon|bryant|jci|niagara|trane|carrier|lennox|mitsubishi|york)\b/i;
  let brand = request.match(maker)?.[0];
  let model = identifiers(request).models[0];
  let previous = false;
  let revision = identifiers(request).revisionLabel;
  for (const row of history) {
    if (row.id === current) continue;
    const meta = row.meta as Record<string, unknown> | null;
    if (meta?.sessionReset || meta?.attachments) break;
    if (row.role === "assistant" && !previous) {
      previous = true;
      const parsed = progress.safeParse(meta?.localProgress);
      if (parsed.success && /^(?:continue|next|go on|try again|finish|resume)\b/i.test(request))
        state.open = parsed.data.filter((s) => s.state !== "observed");
    }
    if (row.role !== "user") continue;
    if (row.user !== userId) break;
    const line = row.content.trim().slice(0, 360);
    if (sensitive.test(line)) break;
    if (state.browser === undefined && /^(?:continue|try again|retry|resume)\b/i.test(request))
      state.browser = browserRequest.test(line);
    const ids = identifiers(line);
    const make = line.match(maker)?.[0];
    if (brand && make && brand.toLowerCase() !== make.toLowerCase()) break;
    brand ??= make;
    const prior = ids.models[0];
    if (prior && model && prior.toLowerCase() !== model.toLowerCase()) break;
    model ??= prior;
    const info = researchFor(line);
    if (info?.restricted || /\b(?:no web|offline|don['’]t (?:use|search)|only use)\b/i.test(line))
      state.restricted = true;
    revision ??= ids.revisionLabel;
    if (make || prior || revision)
      state.equipment = [brand, model, revision].filter(Boolean).join(" ");
    const correction = /^(?:actually|correction|no[, ])/i.test(line);
    if (correction || failed.test(line) || info || make || prior || /\d/.test(line)) {
      const label = correction ? "correction" : failed.test(line) ? "reported failure" : "reported";
      state.facts.unshift(`${label}: ${line.slice(0, 180)}`);
    }
    if (reset.test(line) || state.facts.length >= 5) break;
  }
  if (state.facts.length || state.open.length || state.browser) return state;
}

/** Observable actions, never permission to run them. A successful command
 * is not proof that a requirement was met. */
function operation(text: string) {
  if (/\b(?:search|find|locate|look up)\b/i.test(text))
    return ["search_documents", "search_web", "find", "grep"];
  if (/\bsnapshots?\b/i.test(text)) return [browserSnapshot];
  if (/\b(?:open|navigate|visit)\b/i.test(text))
    return [
      "read_document",
      "read_web_page",
      "read",
      "search_documents",
      browserNavigate,
      browserSnapshot,
    ];
  if (/\b(?:read|consult)\b/i.test(text))
    return ["read_document", "read_web_page", "read", "search_documents", browserSnapshot];
  if (/\b(?:run|execute|compile)\b/i.test(text)) return ["bash"];
  if (/\b(?:edit|write to|patch)\b/i.test(text)) return ["edit", "write"];
}
// Even a missing or rejected plan must not waive the requirement for evidence
// when someone explicitly asks for a test run. A tool result is necessary,
// never sufficient proof that the tests actually passed.
export const requestsTestRun =
  /\b(?:run|execute)\s+(?:(?:the|all|our|these|those|my|unit|integration|regression|automated|project)\s+)*(?:tests?|test suite|pytest|vitest|jest|(?:npm|pnpm|bun|yarn|go|cargo) test)\b/i;

export class WorkPlan {
  private executed = false;
  steps: Progress = [];
  constructor(
    private readonly request: string,
    private readonly prior?: Progress,
  ) {}
  set(steps: Step[]) {
    this.steps = [
      ...(this.prior ?? []),
      ...steps.map((s) => ({ ...s, state: "pending" as const })),
    ].slice(0, planLimits.max);
  }
  observe(name: string, failed: boolean) {
    if (!failed && /^(?:bash|.*(?:run_tests|execute_command|run_command))$/.test(name))
      this.executed = true;
    const next = this.steps.find(
      (s) => s.state !== "observed" && operation(s.task)?.includes(name),
    );
    if (next) next.state = failed ? "failed" : "observed";
  }
  gap(answer: string) {
    if (
      !this.executed &&
      requestsTestRun.test(this.request) &&
      /\b(?:(?:tests?|suite) (?:all )?(?:pass(?:ed)?|(?:are|is) green)|all (?:\d+ )?passed|I (?:successfully )?ran (?:the )?tests?)\b/i.test(
        answer,
      ) &&
      !/\b(?:no tests? passed|did not run|didn't run|could not run|couldn't run)\b/i.test(answer)
    )
      return "No successful command or test tool result supports the reported test run.";
    const required = operation(this.request);
    if (
      !required ||
      /\b(?:could not|unable|cannot|couldn't|failed|need|missing|didn't|not yet)\b/i.test(answer)
    )
      return;
    const missing = this.steps.some(
      (s) => s.state !== "observed" && required.some((t) => operation(s.task)?.includes(t)),
    );
    if (
      missing &&
      /\b(?:done|completed|i (?:ran|read|opened|checked|edited|searched)|tests? passed)\b/i.test(
        answer,
      )
    )
      return "A requested step was reported complete without a successful matching tool result.";
  }
  persist() {
    return this.steps.filter((s) => !sensitive.test(`${s.task} ${s.check}`));
  }
}

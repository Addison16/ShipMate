import type { Db } from "@shipmate/db";
import { messages } from "@shipmate/db";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { identifiers } from "./identifiers.js";
import { researchFor } from "./research.js";
import { sensitive } from "./solutions.js";

const step = z.object({
  task: z.string().trim().min(1).max(120),
  check: z.string().trim().min(1).max(100),
});
export const planSchema = z.object({ steps: z.array(step).min(2).max(5) });
type Step = z.infer<typeof step>;
const progress = z.array(step.extend({ state: z.enum(["pending", "observed", "failed"]) })).max(5);
export type Progress = z.infer<typeof progress>;
export interface LocalCase {
  facts: string[];
  open: Progress;
  equipment: string;
  restricted: boolean;
}
const reset =
  /\b(?:new|different|another|switch(?:ing)? to)\s+(?:job|unit|equipment|system|controller|project|topic|case|question)\b|\bstart over\b/i;
const follow =
  /^(?:it |that |this |what about|how about|and |still |now |same |is [\d.]|next\b|continue\b|resume\b|finish\b|go on\b|try again\b|actually\b|correction\b|no[, ]|i (?:tried|checked|measured|changed)|\d)/i;
const failed = /\b(?:didn['’]t|doesn['’]t|failed|ruled out|no change|still|did not|won['’]t)\b/i;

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
  const history = await db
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
    .limit(18);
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
  if (state.facts.length || state.open.length) return state;
}

/** Observable actions, never permission to run them. A successful command
 * is not proof that a requirement was met. */
function operation(text: string) {
  if (/\b(?:search|find|locate|look up)\b/i.test(text))
    return ["search_documents", "search_web", "find", "grep"];
  if (/\b(?:read|open|consult)\b/i.test(text))
    return ["read_document", "read_web_page", "read", "search_documents"];
  if (/\b(?:run|execute|compile)\b/i.test(text)) return ["bash"];
  if (/\b(?:edit|write to|patch)\b/i.test(text)) return ["edit", "write"];
}
export class WorkPlan {
  steps: Progress = [];
  constructor(
    private readonly request: string,
    private readonly prior?: Progress,
  ) {}
  set(steps: Step[]) {
    this.steps = [
      ...(this.prior ?? []),
      ...steps.map((s) => ({ ...s, state: "pending" as const })),
    ].slice(0, 5);
  }
  observe(name: string, failed: boolean) {
    const next = this.steps.find(
      (s) => s.state !== "observed" && operation(s.task)?.includes(name),
    );
    if (next) next.state = failed ? "failed" : "observed";
  }
  gap(answer: string) {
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

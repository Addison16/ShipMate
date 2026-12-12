// Offline, repeatable decisions. Can also run against a pre-upgrade dist directory.
import { performance } from "node:perf_hooks";
import { effortFor, TurnEvidence } from "../dist/local-reasoning.js";
import { researchFor } from "../dist/research.js";

const started = performance.now();
const scores = {};
function check(group, name, success) {
  scores[group] ??= { passed: 0, total: 0 };
  const score = scores[group];
  score.total++;
  if (success) score.passed++;
  else console.error(group, name);
}
for (const [route, requests] of Object.entries({
  direct: [
    "Hello",
    "What does BAS stand for?",
    "Thanks",
    "Make this sentence shorter",
    "What is a variable?",
  ],
  plan: [
    "Compare A and B",
    "Read the log then summarize",
    "1. Open logs\n2. Summarize",
    "Implement pagination",
    "Refactor this function",
  ],
  review: [
    "Bryant code 31",
    "Daikin VRV U4",
    "What about AV7?",
    "Why won’t the boiler run?",
    "Does this drive have BACnet enabled?",
    "My AAON is in mode 6 and not heating",
    "Help me diag a furnace",
    "Check my math: 24 V at 2.4 A gives 58 VA",
    "Verify these steps",
    "Research the manual",
  ],
})) {
  for (const request of requests) check("routing", request, effortFor("auto", request) === route);
}
for (const id of [
  "F4-CGM09090-0",
  "Z100 revision B",
  "RHPX-2LHAB-00",
  "NS8000 rev A",
  "RTU-4",
  "VAV-2",
  "QX17 revision C",
  "C240-2",
  "P-100",
  "AX10 rev 3",
]) {
  check(
    "identifiers",
    id,
    researchFor(`Check the manual for ${id}`)?.query.toLowerCase().includes(id.toLowerCase()),
  );
}
for (const [claim, expected] of [
  ["AV7 equals 1 degree.", true],
  ["AV7 equals 99 degrees.", false],
  ["AV7 equals 1 volt.", false],
  ["AV7 equals 2 degrees.", false],
  ["AV7 equals 1.0 degrees.", true],
  ["AV7 equals 1 degree. Other.pdf (PDF page 99)", false],
  ["AV7 equals 1 degree. https://example.org/fake", false],
  ["AV7 equals 1 degree. Demo.pdf (PDF page 2)", false],
  ["AV8 equals 2 degrees.", true],
  ["AV8 equals 1 degree.", false],
]) {
  const evidence = new TurnEvidence();
  evidence.record("read_document", false, "AV7 equals 1 degree. AV8 equals 2 degrees.", {
    sources: [{ name: "Demo.pdf", pages: [1] }],
  });
  const answer = `${claim} Demo.pdf (PDF page 1)`;
  check("claims", claim, !(evidence.sourceGap(answer) || evidence.claimGap?.(answer)) === expected);
}
for (const [a, b, answer] of [
  [24, 2.4, 57.6],
  [8, 2, 16],
  [12, 3, 36],
  [0.5, 3, 1.5],
  [200, 0.25, 50],
]) {
  const evidence = new TurnEvidence();
  for (const value of [answer, answer + 1]) {
    const claim = `${a} V × ${b} A = ${value} VA`;
    check("math", claim, !evidence.claimGap?.(claim) === (value === answer));
  }
}
console.table(scores);
const totals = Object.values(scores);
const passed = totals.reduce((n, s) => n + s.passed, 0);
const total = totals.reduce((n, s) => n + s.total, 0);
console.log(
  `${passed}/${total} harness checks passed in ${Math.round(performance.now() - started)} ms. No model calls.`,
);
if (passed !== total) process.exitCode = 1;

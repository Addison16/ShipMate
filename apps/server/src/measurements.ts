import { identifiers } from "./identifiers.js";

const number = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)`;
const units = String.raw`(?:°\s*[FC]|degrees?(?:\s*[FC]\b)?|volts?|V(?:AC|DC|A)?|amps?|m?A|k?W|k?Pa|psi|Hz|rpm|cfm|%)`;
const equation = new RegExp(
  String.raw`(?<![\w.])(${number})\s*(${units})?\s*([×*x÷/+-])\s*(${number})\s*(${units})?\s*(?:=|equals|gives)\s*(${number})\s*(${units})?(?!\w)`,
  "gi",
);
const reading = new RegExp(String.raw`(?<![\w.])(${number})\s*(${units})(?!\w)`, "gi");
const unit = (s = "") =>
  s
    .toLowerCase()
    .replace(/\s/g, "")
    .replace(/^degrees?/, "°")
    .replace(/^volts?$/, "v")
    .replace(/^amps?$/, "a");
const same = (a: number, b: number) =>
  Math.abs(a - b) < 1e-8 * Math.max(1, Math.abs(a), Math.abs(b));

// Only evaluate explicit binary equations. Never evaluate prose or run model-supplied code.
export function checkMath(text: string) {
  for (const m of text.matchAll(equation)) {
    const [, left, l, op, right, r, value, out] = m;
    const a = Number(left),
      b = Number(right);
    const multiply = /[×*x]/i.test(op ?? "");
    const add = op === "+" || op === "-";
    if (l || r || out) {
      if (multiply && [unit(l), unit(r)].sort().join(",") === "a,v") {
        if (out && !["va", "w"].includes(unit(out)))
          return "Check the units of the voltage and current calculation.";
      } else if (!add || unit(l) !== unit(r) || unit(l) !== unit(out)) continue;
    }
    const result = multiply ? a * b : op === "+" ? a + b : op === "-" ? a - b : a / b;
    if (!Number.isFinite(result) || !same(result, Number(value)))
      return "An explicit equation does not balance. Recalculate it or mark a rounded estimate.";
  }
}
function readings(text: string) {
  return [...text.matchAll(reading)].map((m) => {
    const n = Number(m[1]);
    const u = unit(m[2]);
    if (u === "°f") return { value: ((n - 32) * 5) / 9, unit: "°c" };
    if (u === "ma") return { value: n / 1000, unit: "a" };
    if (u === "kw" || u === "kpa") return { value: n * 1000, unit: u.slice(1) };
    return { value: n, unit: u };
  });
}

function rows(text: string) {
  return text
    .replace(/[*`]/g, "")
    .split(/\n|[.;]\s+|(?=\b(?:av|bv|mv|ai|ao|bi|bo|mi|mo|ui|co)-?\d+\b)/i);
}

/** Match point/value pairs within a row. An unrelated point with the same
 * value is not corroboration. */
export function compareReadings(answer: string, source: string) {
  const table = new Map<string, ReturnType<typeof readings>>();
  for (const row of rows(source)) {
    const point = identifiers(row).points[0]?.toUpperCase().replace("-", "");
    if (!point) continue;
    table.set(point, [...(table.get(point) ?? []), ...readings(row)]);
  }
  for (const row of rows(answer)) {
    const point = identifiers(row).points[0]?.toUpperCase().replace("-", "");
    if (
      !point ||
      /\b(?:you (?:reported|measured)|unknown|unconfirmed|not|might|could|if)\b/i.test(row) ||
      row.includes("?")
    )
      continue;
    const known = table.get(point);
    const claims = readings(row);
    if (!claims.length) continue;
    if (!known?.length)
      return `No matching measurement for ${point} was found in the cited evidence.`;
    if (claims.some((c) => !known.some((k) => c.unit === k.unit && same(c.value, k.value))))
      return `The value or unit for ${point} does not match the cited evidence.`;
    const first = known[0];
    if (
      first &&
      known.length > 1 &&
      claims.length === 1 &&
      known.some((k) => k.unit !== first.unit || !same(k.value, first.value))
    )
      return `The evidence contains multiple readings for ${point}. Specify the applicable row or condition.`;
  }
}

/**
 * Dates in the household's time zone. Months, days and spending caps start at midnight there;
 * without a zone set they follow UTC.
 */

/** YYYY-MM-DD in `zone` at this moment. */
export function localDate(at: Date, zone = "UTC"): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** How far `zone` is ahead of UTC at this moment, in milliseconds. */
function offset(at: number, zone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(at)
      .map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>;
  const local = Date.UTC(p.year ?? 0, (p.month ?? 1) - 1, p.day, p.hour, p.minute, p.second);
  return local - Math.floor(at / 1000) * 1000;
}

/** The moment a calendar day begins in `zone`; days past the end of a month roll over. */
export function dayStart(year: number, month: number, day: number, zone = "UTC"): Date {
  const midnight = Date.UTC(year, month, day);
  // The offset can differ on either side of a clock change, so correct the first guess once.
  const guess = midnight - offset(midnight, zone);
  return new Date(midnight - offset(guess, zone));
}

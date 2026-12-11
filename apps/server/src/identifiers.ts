/** Preserve manufacturer punctuation and one-character revision codes. */
export function identifiers(text: string) {
  const ids = [
    ...new Set(
      (text.match(/\b[a-z][a-z\d]*(?:-[a-z\d]+)*\b/gi) ?? [])
        .filter((id) => id.length <= 80 && /\d/.test(id))
        .map((id) => id.toUpperCase()),
    ),
  ];
  const revision = /\brev(?:ision)?[. #:=-]+([a-z]|\d{1,4}|[a-z]\d{1,3})\b/i.exec(text);
  const points = ids.filter((id) => /^(?:av|bv|mv|ai|ao|bi|bo|mi|mo|ui|co)-?\d+$/i.test(id));
  const models = ids.filter(
    (id) => !points.includes(id) && /\d.*\d/.test(id) && !/^v\d+$/i.test(id),
  );
  return { ids, points, models, revision: revision?.[1], revisionLabel: revision?.[0] };
}

/** Match whole identifiers in either text or a filename. No untrusted regex syntax. */
export function idPattern(id: string) {
  return (
    `(^|[^a-z0-9])` +
    id
      .replace(/[^a-z0-9-]/gi, "")
      .split("-")
      .join("[-_ ]?") +
    `([^a-z0-9]|$)`
  );
}

export function matchesId(text: string, id: string) {
  return new RegExp(idPattern(id), "i").test(text);
}

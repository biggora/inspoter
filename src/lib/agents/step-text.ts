// Text a step row cannot hold. Postgres refuses U+0000 in text and in jsonb,
// and a lone surrogate is not valid UTF-8; either one makes the step insert
// fail. A failed insert after a tool has already run leaves nothing for the
// journal to find, so the same write would be sent again by a retried run.

const REPLACEMENT = "�";

/** The text with U+0000 and lone surrogates replaced by U+FFFD. */
export function scrubText(text: string): string {
  return text.replaceAll("\u0000", REPLACEMENT).toWellFormed();
}

/** Whether the text holds U+0000 or a lone surrogate. */
export function isUnstorableText(text: string): boolean {
  return text.includes("\u0000") || !text.isWellFormed();
}

/** Whether any key or string anywhere inside a JSON value is unstorable. */
export function hasUnstorableText(value: unknown): boolean {
  if (typeof value === "string") return isUnstorableText(value);
  if (Array.isArray(value)) return value.some(hasUnstorableText);
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).some(
      ([key, entry]) => isUnstorableText(key) || hasUnstorableText(entry),
    );
  }
  return false;
}

/** The JSON value with every key and string scrubbed. */
export function scrubJson<T>(value: T): T {
  if (typeof value === "string") return scrubText(value) as T;
  if (Array.isArray(value)) return value.map(scrubJson) as T;
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        scrubText(key),
        scrubJson(entry),
      ]),
    ) as T;
  }
  return value;
}

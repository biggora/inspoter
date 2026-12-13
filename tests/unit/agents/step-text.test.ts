import { describe, expect, it } from "vitest";
import {
  hasUnstorableText,
  scrubJson,
  scrubText,
} from "@/lib/agents/step-text";
import { sanitizeStepPayload } from "@/lib/services/agent-runs";

// Text a step row cannot hold (U+0000, a lone surrogate): found before a tool
// runs, and scrubbed as the backstop of every step write.

describe("hasUnstorableText", () => {
  it.each([
    ["a NUL", "a\u0000b"],
    ["a lone high surrogate", "a\ud800b"],
    ["a lone low surrogate", "\udc00"],
    ["a NUL in a key", { "k\u0000": 1 }],
    ["a NUL deep in an array", { a: [1, { b: ["x\u0000"] }] }],
  ])("finds %s", (_label, value) => {
    expect(hasUnstorableText(value)).toBe(true);
  });

  it.each([
    ["plain text", "hello"],
    ["a valid surrogate pair", "emoji \u{1F600}"],
    ["numbers, null and booleans", { a: 1, b: null, c: false }],
    ["nothing", undefined],
  ])("accepts %s", (_label, value) => {
    expect(hasUnstorableText(value)).toBe(false);
  });
});

describe("scrubText and scrubJson", () => {
  it("replace U+0000 and lone surrogates with U+FFFD", () => {
    expect(scrubText("a\u0000b\ud800c")).toBe("a\ufffdb\ufffdc");
    expect(scrubText("ok \u{1F600}")).toBe("ok \u{1F600}");
  });

  it("scrub keys and strings recursively and keep the rest", () => {
    expect(scrubJson({ "k\u0000": ["a\u0000", 2, null, { b: "c" }] })).toEqual({
      "k\ufffd": ["a\ufffd", 2, null, { b: "c" }],
    });
  });
});

describe("sanitizeStepPayload (the step write's backstop)", () => {
  it("leaves nothing a step insert would refuse", () => {
    const out = sanitizeStepPayload("result \u0000 and \ud800")!;
    expect(hasUnstorableText(out)).toBe(false);
  });
});

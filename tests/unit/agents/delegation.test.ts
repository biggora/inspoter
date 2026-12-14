import { describe, expect, it } from "vitest";
import {
  checkTokenDelegation,
  delegationCeiling,
  SCHEDULED_AGENT_TOKEN_KEYS,
  type TokenDelegationInput,
} from "@/lib/agents/delegation";
import type { TokenScope } from "@/lib/mcp/scopes";

// FR-AGT-007 / AC-AGT-017: a token may hand an agent only the rights it holds
// itself. The agent runs its instructions with its own scopes, so a token
// without mail:write that edits the text of an agent with mail:write would
// effectively hold mail:write (confused deputy, plan 5.b).

const WRITER: readonly TokenScope[] = ["agents:read", "agents:write"];

function token(...extra: TokenScope[]): TokenScope[] {
  return [...WRITER, ...extra];
}

type UpdateInput = Extract<TokenDelegationInput, { operation: "update" }>;

function update(overrides: Partial<UpdateInput> = {}): UpdateInput {
  return {
    operation: "update",
    tokenScopes: token("logs:read"),
    storedScopes: ["logs:read"],
    systemKey: null,
    changedKeys: ["instructions"],
    hasActiveSchedule: false,
    reviewPending: false,
    ...overrides,
  };
}

describe("delegationCeiling", () => {
  it("is the token scopes that an agent may hold, and nothing else", () => {
    expect(
      delegationCeiling(["logs:read", "agents:read", "agents:write"]),
    ).toEqual(["logs:read"]);
    expect(delegationCeiling(["agents:read", "agents:write"])).toEqual([]);
    expect(delegationCeiling([])).toEqual([]);
  });

  it("never contains an agent-only or token-only scope", () => {
    const ceiling = delegationCeiling([
      "mail:read",
      "apps:write",
      "management:read",
      "agents:write",
      "future:x",
    ] as never);

    expect(ceiling).toEqual(["mail:read"]);
  });
});

describe("checkTokenDelegation: create", () => {
  const create = (
    tokenScopes: readonly TokenScope[],
    scopes?: readonly string[],
  ) =>
    checkTokenDelegation({ operation: "create", tokenScopes, scopes }) as {
      ok: boolean;
      reason?: string;
      missingScopes?: string[];
    };

  it("allows an agent within the token's rights", () => {
    expect(create(token("logs:read", "mail:read"), ["logs:read"])).toEqual({
      ok: true,
    });
    expect(create(token("logs:read"), [])).toEqual({ ok: true });
    expect(create(token("logs:read"))).toEqual({ ok: true });
  });

  it("refuses a scope beyond the token's rights and names it", () => {
    expect(create(token("logs:read"), ["logs:read", "mail:write"])).toEqual({
      ok: false,
      reason: "AGENT_EXCEEDS_TOKEN",
      missingScopes: ["mail:write"],
    });
  });

  it.each([
    ["an agent-only scope", "apps:read"],
    ["a management scope", "management:write"],
    ["a token-only scope", "agents:write"],
    ["an unknown scope", "future:x"],
  ])("refuses %s even though the token cannot hold it either", (_, scope) => {
    const result = create(token("logs:read"), [scope]);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("AGENT_EXCEEDS_TOKEN");
    expect(result.missingScopes).toEqual([scope]);
  });

  it("refuses a token without agents:read (rule 5)", () => {
    expect(create(["agents:write", "logs:read"], ["logs:read"])).toEqual({
      ok: false,
      reason: "AGENTS_READ_REQUIRED",
      missingScopes: [],
    });
  });

  it("refuses a token without agents:write, whatever else it holds", () => {
    expect(create(["agents:read", "logs:read"], ["logs:read"])).toEqual({
      ok: false,
      reason: "AGENTS_WRITE_REQUIRED",
      missingScopes: [],
    });
    expect(create([])).toMatchObject({ ok: false });
  });
});

describe("checkTokenDelegation: update", () => {
  const run = (overrides: Partial<UpdateInput> = {}) =>
    checkTokenDelegation(update(overrides));

  it("allows an edit of an agent within the token's rights", () => {
    expect(run()).toEqual({ ok: true });
    expect(
      run({
        tokenScopes: token("logs:read", "mail:read"),
        storedScopes: ["logs:read"],
        nextScopes: ["logs:read", "mail:read"],
        changedKeys: ["instructions", "scopes"],
      }),
    ).toEqual({ ok: true });
  });

  it("allows narrowing an agent's scopes", () => {
    expect(
      run({
        tokenScopes: token("logs:read", "mail:read"),
        storedScopes: ["logs:read", "mail:read"],
        nextScopes: ["logs:read"],
        changedKeys: ["scopes"],
      }),
    ).toEqual({ ok: true });
  });

  it("refuses new scopes beyond the token (rule 2)", () => {
    expect(
      run({
        nextScopes: ["logs:read", "mail:write"],
        changedKeys: ["scopes"],
      }),
    ).toEqual({
      ok: false,
      reason: "AGENT_EXCEEDS_TOKEN",
      missingScopes: ["mail:write"],
    });
  });

  it("refuses to edit the instructions of an agent that holds more than the token (rule 1)", () => {
    expect(run({ storedScopes: ["logs:read", "mail:write"] })).toEqual({
      ok: false,
      reason: "AGENT_EXCEEDS_TOKEN",
      missingScopes: ["mail:write"],
    });
  });

  it("refuses even a narrowing edit of such an agent: the rest of the text still runs", () => {
    expect(
      run({
        storedScopes: ["logs:read", "mail:write"],
        nextScopes: ["logs:read"],
        changedKeys: ["scopes"],
      }),
    ).toMatchObject({ ok: false, reason: "AGENT_EXCEEDS_TOKEN" });
  });

  it.each(["apps:read", "apps:write", "management:read", "management:write"])(
    "treats an agent holding %s as read-only to a token",
    (scope) => {
      expect(run({ storedScopes: ["logs:read", scope] })).toEqual({
        ok: false,
        reason: "AGENT_EXCEEDS_TOKEN",
        missingScopes: [scope],
      });
    },
  );

  it("refuses on an unknown stored scope instead of dropping it (rule 1)", () => {
    expect(run({ storedScopes: ["logs:read", "future:x"] })).toEqual({
      ok: false,
      reason: "AGENT_EXCEEDS_TOKEN",
      missingScopes: ["future:x"],
    });
    expect(run({ storedScopes: [""] })).toMatchObject({ ok: false });
  });

  it("refuses an agent with a systemKey, before anything else", () => {
    expect(run({ systemKey: "executive-briefs" })).toEqual({
      ok: false,
      reason: "AGENT_PROTECTED",
      missingScopes: [],
    });
    // Even with scopes that would otherwise pass and no scope change at all.
    expect(
      run({ systemKey: "x", storedScopes: [], changedKeys: ["description"] }),
    ).toMatchObject({ ok: false, reason: "AGENT_PROTECTED" });
  });

  it("refuses a token without agents:read, or without agents:write (rule 5)", () => {
    expect(run({ tokenScopes: ["agents:write", "logs:read"] })).toMatchObject({
      ok: false,
      reason: "AGENTS_READ_REQUIRED",
    });
    expect(run({ tokenScopes: ["agents:read", "logs:read"] })).toMatchObject({
      ok: false,
      reason: "AGENTS_WRITE_REQUIRED",
    });
  });

  describe("an agent with an active schedule (rule 4)", () => {
    it.each([["instructions"], ["name"], ["maxTokens"], ["maxSteps"]])(
      "closes %s",
      (key) => {
        expect(run({ hasActiveSchedule: true, changedKeys: [key] })).toEqual({
          ok: false,
          reason: "AGENT_SCHEDULED",
          missingScopes: [],
        });
      },
    );

    it.each([["scopes"], ["timeoutSeconds"]])("closes %s", (key) => {
      expect(
        run({
          hasActiveSchedule: true,
          changedKeys: [key],
          nextScopes: ["logs:read"],
        }),
      ).toMatchObject({ ok: false, reason: "AGENT_SCHEDULED" });
    });

    it("counts nextScopes as a scopes key even if the caller left it out", () => {
      expect(
        run({
          hasActiveSchedule: true,
          changedKeys: ["description"],
          nextScopes: ["logs:read"],
        }),
      ).toMatchObject({ ok: false, reason: "AGENT_SCHEDULED" });
    });

    it("closes the whole write if one key is outside the allowance", () => {
      expect(
        run({
          hasActiveSchedule: true,
          changedKeys: ["description", "instructions"],
        }),
      ).toMatchObject({ ok: false, reason: "AGENT_SCHEDULED" });
    });

    it("lets the description and a pause through", () => {
      expect([...SCHEDULED_AGENT_TOKEN_KEYS].sort()).toEqual([
        "description",
        "isActive",
      ]);
      expect(
        run({ hasActiveSchedule: true, changedKeys: ["description"] }),
      ).toEqual({ ok: true });
      expect(
        run({ hasActiveSchedule: true, changedKeys: ["isActive"] }),
      ).toEqual({ ok: true });
    });

    it("reports a permission failure before the schedule", () => {
      expect(
        run({
          hasActiveSchedule: true,
          changedKeys: ["instructions"],
          storedScopes: ["mail:write"],
        }),
      ).toMatchObject({ ok: false, reason: "AGENT_EXCEEDS_TOKEN" });
    });
  });

  describe("while a token's prompt edit is unreviewed (rule 6)", () => {
    const pending = { reviewPending: true };

    it("refuses any widening of the scopes", () => {
      expect(
        run({
          ...pending,
          tokenScopes: token("logs:read", "mail:read"),
          nextScopes: ["logs:read", "mail:read"],
          changedKeys: ["scopes"],
        }),
      ).toEqual({
        ok: false,
        reason: "AGENT_TOKEN_EDIT_UNREVIEWED",
        missingScopes: [],
      });
    });

    it("refuses a swap that adds one scope while dropping another", () => {
      expect(
        run({
          ...pending,
          tokenScopes: token("logs:read", "mail:read"),
          nextScopes: ["mail:read"],
          changedKeys: ["scopes"],
        }),
      ).toMatchObject({ ok: false, reason: "AGENT_TOKEN_EDIT_UNREVIEWED" });
    });

    it("lets a narrowing, a same-set write and a text edit through", () => {
      const wide = {
        ...pending,
        tokenScopes: token("logs:read", "mail:read"),
        storedScopes: ["logs:read", "mail:read"],
      };

      expect(
        run({ ...wide, nextScopes: ["logs:read"], changedKeys: ["scopes"] }),
      ).toEqual({ ok: true });
      expect(
        run({
          ...wide,
          nextScopes: ["mail:read", "logs:read"],
          changedKeys: ["scopes"],
        }),
      ).toEqual({ ok: true });
      expect(run({ ...wide, changedKeys: ["instructions"] })).toEqual({
        ok: true,
      });
    });

    it("does not apply when no review is pending", () => {
      expect(
        run({
          tokenScopes: token("logs:read", "mail:read"),
          nextScopes: ["logs:read", "mail:read"],
          changedKeys: ["scopes"],
        }),
      ).toEqual({ ok: true });
    });

    it("reports exceeding the token before the pending review", () => {
      expect(
        run({
          ...pending,
          nextScopes: ["logs:read", "mail:write"],
          changedKeys: ["scopes"],
        }),
      ).toMatchObject({ ok: false, reason: "AGENT_EXCEEDS_TOKEN" });
    });
  });
});

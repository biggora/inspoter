import { describe, expect, it } from "vitest";
import {
  createWebhookTokenSchema,
  updateWebhookTokenScopesSchema,
} from "@/lib/validation/webhookTokens";

describe("createWebhookTokenSchema", () => {
  it("defaults scopes to an empty array so the pre-MCP body still validates", () => {
    const parsed = createWebhookTokenSchema.parse({ name: "CI pipeline" });

    expect(parsed).toEqual({ name: "CI pipeline", scopes: [] });
  });

  it("accepts the declared scopes", () => {
    const parsed = createWebhookTokenSchema.parse({
      name: "Assistant",
      scopes: ["mail:read", "mail:write", "logs:read"],
    });

    expect(parsed.scopes).toEqual(["mail:read", "mail:write", "logs:read"]);
  });

  it("rejects an unknown scope", () => {
    const result = createWebhookTokenSchema.safeParse({
      name: "Assistant",
      scopes: ["mail:delete"],
    });

    expect(result.success).toBe(false);
  });

  it("still requires a non-blank name", () => {
    expect(
      createWebhookTokenSchema.safeParse({ name: "   ", scopes: [] }).success,
    ).toBe(false);
  });
});

describe("agents:write needs agents:read (FR-AGT-007)", () => {
  it("accepts the pair, in either order, alongside MCP scopes", () => {
    for (const scopes of [
      ["agents:read", "agents:write"],
      ["agents:write", "logs:read", "agents:read"],
    ]) {
      expect(
        createWebhookTokenSchema.safeParse({ name: "Config", scopes }).success,
      ).toBe(true);
      expect(updateWebhookTokenScopesSchema.safeParse({ scopes }).success).toBe(
        true,
      );
    }
  });

  it("refuses agents:write without agents:read on create and update", () => {
    for (const scopes of [["agents:write"], ["logs:read", "agents:write"]]) {
      const create = createWebhookTokenSchema.safeParse({
        name: "Config",
        scopes,
      });
      const update = updateWebhookTokenScopesSchema.safeParse({ scopes });

      expect(create.success).toBe(false);
      expect(update.success).toBe(false);
      expect(update.error?.issues[0]?.message).toContain("agents:read");
    }
  });

  it("still accepts agents:read alone", () => {
    expect(
      updateWebhookTokenScopesSchema.safeParse({ scopes: ["agents:read"] })
        .success,
    ).toBe(true);
  });
});

describe("updateWebhookTokenScopesSchema", () => {
  it("accepts an empty array, which downgrades the token to webhooks only", () => {
    expect(updateWebhookTokenScopesSchema.parse({ scopes: [] })).toEqual({
      scopes: [],
    });
  });

  it("requires the scopes key and rejects extra keys", () => {
    expect(updateWebhookTokenScopesSchema.safeParse({}).success).toBe(false);
    expect(
      updateWebhookTokenScopesSchema.safeParse({
        scopes: ["logs:read"],
        name: "renamed",
      }).success,
    ).toBe(false);
  });
});

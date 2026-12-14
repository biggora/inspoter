import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
const HASH = createHash("sha256").update(SECRET).digest("hex");

const findUnique = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: { webhookToken: { findUnique } } }));

import { isTokenOnlySecret } from "@/lib/services/webhookTokens";

function seed(row: {
  scopes: string[];
  revokedAt?: Date | null;
  channelId?: string | null;
}) {
  findUnique.mockImplementation(
    async ({ where }: { where: { tokenHash: string } }) =>
      where.tokenHash === HASH
        ? { revokedAt: null, channelId: null, ...row }
        : null,
  );
}

// SEC-C1-001: auth.ts takes the Authorization value trimmed (the Headers API
// does that), then strips Bearer. The check must find the same token.
describe("isTokenOnlySecret", () => {
  it.each([
    SECRET,
    `Bearer ${SECRET}`,
    ` Bearer ${SECRET}`,
    `bearer ${SECRET}`,
    `  BEARER   ${SECRET}  `,
  ])("detects %j", async (value) => {
    seed({ scopes: ["logs:read", "agents:read"] });
    expect(await isTokenOnlySecret(value)).toBe(true);
  });

  // Barrier 3 keys off isTokenOnlyScope, so agents:write counts on its own too.
  it.each([["agents:write"], ["agents:read", "agents:write"]])(
    "detects a token holding %j",
    async (...scopes) => {
      seed({ scopes });
      expect(await isTokenOnlySecret(SECRET)).toBe(true);
    },
  );

  it("is false for other secrets, plain MCP scopes, revoked and channel tokens", async () => {
    seed({ scopes: ["agents:read"] });
    expect(await isTokenOnlySecret("something-else")).toBe(false);
    seed({ scopes: ["logs:read"] });
    expect(await isTokenOnlySecret(SECRET)).toBe(false);
    seed({ scopes: ["agents:read"], revokedAt: new Date() });
    expect(await isTokenOnlySecret(SECRET)).toBe(false);
    seed({ scopes: ["agents:read"], channelId: "c1" });
    expect(await isTokenOnlySecret(SECRET)).toBe(false);
  });
});

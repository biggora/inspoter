import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// A saved external MCP server may not carry the live secret of an Inspoter API
// token that holds agents:* (AC-AGT-015). The service refuses it by throwing
// McpTokenIsInspoterTokenError (tests/integration/services/mcp-servers.test.ts);
// these tests pin what the session routes make of that error: HTTP 400 with the
// bare machine code, which the dashboard dialog turns into a field message.
// The service is mocked (no database in the unit project); the error class and
// the error-to-response mapping stay real.

const { requireAuthWithWorkspaceHeaderMock, createMock, updateMock, activity } =
  vi.hoisted(() => ({
    requireAuthWithWorkspaceHeaderMock: vi.fn(),
    createMock: vi.fn(),
    updateMock: vi.fn(),
    activity: vi.fn(),
  }));

vi.mock("@/lib/auth/dal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/dal")>();
  return {
    ...actual,
    requireAuthWithWorkspaceHeader: requireAuthWithWorkspaceHeaderMock,
  };
});

vi.mock("@/lib/services/mcp-servers", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/mcp-servers")>();
  return { ...actual, create: createMock, update: updateMock };
});

vi.mock("@/lib/services/activity", () => ({ recordActivity: activity }));

// Static, so the route's heavy import graph loads at collection time rather
// than inside the first test's timeout.
import { POST } from "@/app/api/mcp-servers/route";
import { PATCH } from "@/app/api/mcp-servers/[id]/route";
import { McpTokenIsInspoterTokenError } from "@/lib/services/mcp-servers";

const SYNTHETIC_SECRET = "synthetic-not-a-real-token";

function jsonRequest(path: string, method: string, body: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  requireAuthWithWorkspaceHeaderMock.mockReset().mockResolvedValue({
    operator: { id: "test-operator", username: "tester" },
    workspace: { id: "test-workspace" },
  });
  createMock.mockReset().mockRejectedValue(new McpTokenIsInspoterTokenError());
  updateMock.mockReset().mockRejectedValue(new McpTokenIsInspoterTokenError());
  activity.mockReset();
});

describe("MCP_TOKEN_IS_INSPOTER_TOKEN on the session routes", () => {
  it("POST /api/mcp-servers answers 400 with the bare code and records nothing", async () => {
    const res = await POST(
      jsonRequest("/api/mcp-servers", "POST", {
        label: "Self",
        prefix: "self",
        url: "https://mcp.example.com/mcp",
        token: SYNTHETIC_SECRET,
      }),
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: "MCP_TOKEN_IS_INSPOTER_TOKEN",
    });
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(activity).not.toHaveBeenCalled();
  });

  it("PATCH /api/mcp-servers/[id] answers 400 with the bare code and records nothing", async () => {
    const res = await PATCH(
      jsonRequest("/api/mcp-servers/srv-1", "PATCH", {
        token: SYNTHETIC_SECRET,
      }),
      { params: Promise.resolve({ id: "srv-1" }) },
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: "MCP_TOKEN_IS_INSPOTER_TOKEN",
    });
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(activity).not.toHaveBeenCalled();
  });
});

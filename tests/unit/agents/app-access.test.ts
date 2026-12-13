import { describe, expect, it } from "vitest";
import type { AssistantAccess } from "@/generated/prisma/client";
import { AppIntegration } from "@/generated/prisma/client";
import {
  MAX_ASSISTANT_ACCESS,
  assistantAccessOptions,
  clampAssistantAccess,
} from "@/lib/agents/app-access";

describe("MAX_ASSISTANT_ACCESS", () => {
  it("covers every app and mirrors the v1 tool catalogue", () => {
    expect(Object.keys(MAX_ASSISTANT_ACCESS).sort()).toEqual(
      Object.values(AppIntegration).sort(),
    );
    expect(MAX_ASSISTANT_ACCESS).toEqual({
      SEERR: "WRITE",
      RADARR: "READ",
      SONARR: "READ",
      LIDARR: "READ",
      QBITTORRENT: "READ",
      ADGUARD: "NONE",
      PROWLARR: "NONE",
      MYSPEED: "NONE",
    });
  });

  it("is assignable from the Prisma enum values", () => {
    const levels: AssistantAccess[] = ["NONE", "READ", "WRITE"];
    expect(levels).toHaveLength(3);
  });
});

describe("assistantAccessOptions", () => {
  it.each([
    ["SEERR", ["NONE", "READ", "WRITE"]],
    ["RADARR", ["NONE", "READ"]],
    ["QBITTORRENT", ["NONE", "READ"]],
    ["ADGUARD", ["NONE"]],
    ["MYSPEED", ["NONE"]],
  ] as const)("%s offers %j", (app, expected) => {
    expect(assistantAccessOptions(app)).toEqual(expected);
  });
});

describe("clampAssistantAccess", () => {
  it("lowers an access above the ceiling", () => {
    expect(clampAssistantAccess("RADARR", "WRITE")).toBe("READ");
    expect(clampAssistantAccess("ADGUARD", "READ")).toBe("NONE");
    expect(clampAssistantAccess("ADGUARD", "WRITE")).toBe("NONE");
  });

  it("keeps an access at or below the ceiling", () => {
    expect(clampAssistantAccess("SEERR", "WRITE")).toBe("WRITE");
    expect(clampAssistantAccess("RADARR", "READ")).toBe("READ");
    expect(clampAssistantAccess("RADARR", "NONE")).toBe("NONE");
  });
});

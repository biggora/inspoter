import { describe, expect, it } from "vitest";
import {
  effectiveAccess,
  minAccess,
  parseIntegrationSnapshot,
  scopeAccessLevel,
  type IntegrationAccess,
} from "@/lib/agents/integrations/access";

// The gate matrix of FR-AGT-004: scope x connection ceiling x trigger can only
// narrow, and unreadable snapshots read as "no apps".

const LEVELS: IntegrationAccess[] = ["NONE", "READ", "WRITE"];

describe("scopeAccessLevel", () => {
  it("maps the agent-only app scopes to a level", () => {
    expect(scopeAccessLevel([])).toBe("NONE");
    expect(scopeAccessLevel(["logs:read"])).toBe("NONE");
    expect(scopeAccessLevel(["apps:read"])).toBe("READ");
    expect(scopeAccessLevel(["apps:write"])).toBe("WRITE");
    expect(scopeAccessLevel(["apps:read", "apps:write"])).toBe("WRITE");
  });
});

describe("minAccess", () => {
  it("returns the lower level", () => {
    expect(minAccess("WRITE", "READ")).toBe("READ");
    expect(minAccess("READ", "WRITE")).toBe("READ");
    expect(minAccess("NONE", "WRITE")).toBe("NONE");
    expect(minAccess("WRITE", "WRITE")).toBe("WRITE");
  });
});

describe("effectiveAccess", () => {
  it("is the lowest of scope and connection for a MANUAL run (SEERR)", () => {
    for (const scopeLevel of LEVELS) {
      for (const connectionAccess of LEVELS) {
        expect(
          effectiveAccess({
            scopeLevel,
            connectionAccess,
            app: "SEERR",
            trigger: "MANUAL",
          }),
        ).toBe(minAccess(scopeLevel, connectionAccess));
      }
    }
  });

  it("caps a SCHEDULE run at READ and leaves NONE alone", () => {
    for (const scopeLevel of LEVELS) {
      for (const connectionAccess of LEVELS) {
        const expected = minAccess(
          minAccess(scopeLevel, connectionAccess),
          "READ",
        );
        expect(
          effectiveAccess({
            scopeLevel,
            connectionAccess,
            app: "SEERR",
            trigger: "SCHEDULE",
          }),
        ).toBe(expected);
      }
    }
  });

  it("does not cap a CHAT run", () => {
    expect(
      effectiveAccess({
        scopeLevel: "WRITE",
        connectionAccess: "WRITE",
        app: "SEERR",
        trigger: "CHAT",
      }),
    ).toBe("WRITE");
  });

  it("clamps to the app's ceiling", () => {
    expect(
      effectiveAccess({
        scopeLevel: "WRITE",
        connectionAccess: "WRITE",
        app: "RADARR",
        trigger: "CHAT",
      }),
    ).toBe("READ");
    expect(
      effectiveAccess({
        scopeLevel: "WRITE",
        connectionAccess: "WRITE",
        app: "ADGUARD",
        trigger: "MANUAL",
      }),
    ).toBe("NONE");
  });
});

describe("parseIntegrationSnapshot", () => {
  const app = { id: "c1", app: "SEERR", label: "Requests", access: "WRITE" };

  it("accepts a well-formed snapshot", () => {
    expect(parseIntegrationSnapshot({ apps: [app] })).toEqual({ apps: [app] });
  });

  it("fails closed on the column default, garbage and legacy shapes", () => {
    for (const bad of [{}, null, undefined, "x", 3, [], { apps: "x" }]) {
      expect(parseIntegrationSnapshot(bad)).toEqual({ apps: [] });
    }
  });

  it("drops the whole snapshot for an unknown app or a bad access", () => {
    expect(
      parseIntegrationSnapshot({ apps: [{ ...app, app: "PLEX" }] }),
    ).toEqual({ apps: [] });
    expect(
      parseIntegrationSnapshot({ apps: [{ ...app, access: "NONE" }] }),
    ).toEqual({ apps: [] });
    expect(
      parseIntegrationSnapshot({ apps: [app, { ...app, access: "ADMIN" }] }),
    ).toEqual({ apps: [] });
  });
});

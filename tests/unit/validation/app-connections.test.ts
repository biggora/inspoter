import { describe, expect, it } from "vitest";
import {
  createAppConnectionSchema,
  missingSecretField,
  normalizeBaseUrl,
  proxyConflictField,
  updateAppConnectionSchema,
} from "@/lib/validation/app-connections";

describe("normalizeBaseUrl", () => {
  it.each([
    ["http://nas.lan:7878", "http://nas.lan:7878"],
    ["  https://nas.lan/radarr/  ", "https://nas.lan/radarr"],
    ["https://NAS.lan///", "https://nas.lan"],
  ])("normalises %s", (raw, expected) => {
    expect(normalizeBaseUrl(raw)).toBe(expected);
  });

  it.each([
    "ftp://nas.lan",
    "nas.lan",
    "https://user:pass@nas.lan",
    "https://nas.lan/?token=1",
    "https://nas.lan/#x",
    "",
  ])("rejects %s", (raw) => {
    expect(normalizeBaseUrl(raw)).toBeNull();
  });
});

describe("missingSecretField", () => {
  it("requires an API key for the *arr family", () => {
    expect(missingSecretField("RADARR", {})).toBe("apiKey");
    expect(missingSecretField("RADARR", { apiKey: "k" })).toBeNull();
  });

  it("does not require credentials where the app can run open", () => {
    expect(missingSecretField("ADGUARD", {})).toBeNull();
    expect(missingSecretField("QBITTORRENT", {})).toBeNull();
    expect(missingSecretField("MYSPEED", {})).toBeNull();
  });
});

describe("proxy credential validation", () => {
  it("needs a username and a password together, or a token alone", () => {
    expect(
      missingSecretField("RADARR", { apiKey: "k", proxyUsername: "s" }),
    ).toBe("proxyPassword");
    expect(
      missingSecretField("RADARR", { apiKey: "k", proxyPassword: "p" }),
    ).toBe("proxyUsername");
    expect(
      missingSecretField("RADARR", {
        apiKey: "k",
        proxyUsername: "s",
        proxyPassword: "p",
      }),
    ).toBeNull();
    expect(
      missingSecretField("RADARR", { apiKey: "k", proxyToken: "t" }),
    ).toBeNull();
    // Also for an app that runs without credentials.
    expect(missingSecretField("MYSPEED", { proxyUsername: "s" })).toBe(
      "proxyPassword",
    );
  });
});

describe("proxy credential vs an app that uses Authorization", () => {
  it("rejects a proxy credential next to AdGuard's own sign-in", () => {
    expect(
      proxyConflictField("ADGUARD", {
        username: "u",
        password: "p",
        proxyToken: "t",
      }),
    ).toBe("proxyToken");
    expect(
      proxyConflictField("ADGUARD", {
        username: "u",
        password: "p",
        proxyUsername: "s",
        proxyPassword: "x",
      }),
    ).toBe("proxyUsername");
  });

  it("allows it when the app sends nothing of its own, or does not use Authorization", () => {
    expect(proxyConflictField("ADGUARD", { proxyToken: "t" })).toBeNull();
    expect(
      proxyConflictField("RADARR", { apiKey: "k", proxyToken: "t" }),
    ).toBeNull();
  });

  it("fails the create schema on the proxy field", () => {
    const result = createAppConnectionSchema.safeParse({
      app: "ADGUARD",
      label: "DNS",
      baseUrl: "http://dns.lan",
      username: "u",
      password: "p",
      proxyToken: "t",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["proxyToken"]);
  });
});

describe("createAppConnectionSchema", () => {
  const valid = {
    app: "RADARR",
    label: "  Movies ",
    baseUrl: "http://nas.lan:7878/",
    apiKey: "key",
  };

  it("trims, normalises and defaults", () => {
    expect(createAppConnectionSchema.parse(valid)).toMatchObject({
      label: "Movies",
      baseUrl: "http://nas.lan:7878",
      allowInsecureTls: false,
    });
  });

  it("requires the app's secret", () => {
    const result = createAppConnectionSchema.safeParse({
      ...valid,
      apiKey: undefined,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["apiKey"]);
  });

  it("treats the public address as optional and normalises it", () => {
    expect(
      createAppConnectionSchema.parse({ ...valid, publicUrl: "" }).publicUrl,
    ).toBe("");
    expect(
      createAppConnectionSchema.parse({
        ...valid,
        publicUrl: " https://movies.example.com/ ",
      }).publicUrl,
    ).toBe("https://movies.example.com");
    expect(
      createAppConnectionSchema.safeParse({ ...valid, publicUrl: "nope" })
        .success,
    ).toBe(false);
  });

  it("rejects an unknown app, an empty label and a bad URL", () => {
    for (const bad of [
      { ...valid, app: "PLEX" },
      { ...valid, label: " " },
      { ...valid, baseUrl: "javascript:alert(1)" },
    ]) {
      expect(createAppConnectionSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("updateAppConnectionSchema", () => {
  it("accepts a partial patch and leaves absent secret fields undefined", () => {
    const parsed = updateAppConnectionSchema.parse({ label: "New" });
    expect(parsed).toEqual({ label: "New" });
  });

  it("keeps an empty string so a field can be cleared", () => {
    expect(updateAppConnectionSchema.parse({ password: "" })).toEqual({
      password: "",
    });
  });

  it("does not allow changing the app", () => {
    expect(updateAppConnectionSchema.parse({ app: "SONARR" })).toEqual({});
  });
});

describe("agentAccess", () => {
  const valid = {
    app: "SEERR",
    label: "Requests",
    baseUrl: "http://nas.lan:5055",
    apiKey: "key",
  };

  it("is optional on create (the service defaults it to NONE)", () => {
    expect(createAppConnectionSchema.parse(valid).agentAccess).toBeUndefined();
  });

  it.each(["NONE", "READ", "WRITE"])("accepts %s", (agentAccess) => {
    expect(
      createAppConnectionSchema.parse({ ...valid, agentAccess }).agentAccess,
    ).toBe(agentAccess);
    expect(updateAppConnectionSchema.parse({ agentAccess })).toEqual({
      agentAccess,
    });
  });

  it("rejects an unknown level on create and update", () => {
    expect(
      createAppConnectionSchema.safeParse({ ...valid, agentAccess: "ADMIN" })
        .success,
    ).toBe(false);
    expect(
      updateAppConnectionSchema.safeParse({ agentAccess: "read" }).success,
    ).toBe(false);
  });
});

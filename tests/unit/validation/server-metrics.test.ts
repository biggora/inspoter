import { describe, expect, it } from "vitest";

import { validateMetricsPayload } from "@/lib/validation/server-metrics";

// Only the optional `temperature` block is covered here; the rest of the
// payload contract is exercised through the ingestion integration tests and
// the OpenAPI example check.

function payload(extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    agentVersion: "0.2.0",
    capturedAt: new Date().toISOString(),
    hostname: "web-1",
    ips: ["8.8.8.8"],
    cpu: { usagePercent: 10, load1: 0.1, load5: 0.2, load15: 0.3 },
    memory: {
      totalBytes: 1000,
      availableBytes: 500,
      swapTotalBytes: 0,
      swapFreeBytes: 0,
    },
    filesystem: { mount: "/", totalBytes: 2000, availableBytes: 1000 },
    uptimeSeconds: 3600,
    ...extra,
  };
}

describe("validateMetricsPayload() temperature", () => {
  it("accepts an old-agent payload without the key and leaves it undefined", () => {
    const result = validateMetricsPayload(payload());
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.temperature).toBeUndefined();
  });

  it("passes a valid reading through", () => {
    const result = validateMetricsPayload(
      payload({ temperature: { cpuCelsius: 54.5 } }),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.temperature).toEqual({ cpuCelsius: 54.5 });
    }
  });

  it("accepts the range boundaries", () => {
    for (const cpuCelsius of [-50, 0, 200]) {
      expect(
        validateMetricsPayload(payload({ temperature: { cpuCelsius } }))
          .success,
      ).toBe(true);
    }
  });

  it.each([-50.1, 200.1, Number.NaN])("rejects %s", (cpuCelsius) => {
    const result = validateMetricsPayload(
      payload({ temperature: { cpuCelsius } }),
    );
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe("INVALID_PAYLOAD");
  });

  it("rejects a non-number, a missing cpuCelsius, and unknown keys", () => {
    for (const temperature of [
      { cpuCelsius: "54" },
      {},
      null,
      { cpuCelsius: 54, gpuCelsius: 60 },
    ]) {
      expect(validateMetricsPayload(payload({ temperature })).success).toBe(
        false,
      );
    }
  });

  it("still rejects unknown top-level keys", () => {
    expect(validateMetricsPayload(payload({ extra: 1 })).success).toBe(false);
  });
});

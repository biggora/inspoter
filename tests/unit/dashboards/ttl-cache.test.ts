import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTtlCache } from "@/lib/dashboards/ttl-cache";

class Soft extends Error {}
class Hard extends Error {}

function makeCache() {
  return createTtlCache<string>({
    successTtlMs: 1_000,
    errorTtlMs: 100,
    errorTtlFor: (error) => (error instanceof Soft ? 5_000 : undefined),
    cacheError: (error): error is Error => error instanceof Soft,
    maxEntries: 3,
  });
}

describe("createTtlCache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("serves a value from cache until its TTL passes", async () => {
    const cache = makeCache();
    const load = vi.fn().mockResolvedValue("a");

    await cache.get("k", load);
    await cache.get("k", load);
    expect(load).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1_001);
    await cache.get("k", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shares one in-flight load between concurrent callers", async () => {
    const cache = makeCache();
    let release!: (value: string) => void;
    const load = vi.fn(
      () => new Promise<string>((resolve) => (release = resolve)),
    );

    const calls = [
      cache.get("k", load),
      cache.get("k", load),
      cache.get("k", load),
    ];
    release("shared");

    await expect(Promise.all(calls)).resolves.toEqual([
      "shared",
      "shared",
      "shared",
    ]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("remembers an accepted failure for the per-error TTL, then retries", async () => {
    const cache = makeCache();
    const load = vi.fn().mockRejectedValue(new Soft("down"));

    await expect(cache.get("k", load)).rejects.toBeInstanceOf(Soft);
    vi.advanceTimersByTime(1_000);
    await expect(cache.get("k", load)).rejects.toBeInstanceOf(Soft);
    expect(load).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(4_001);
    await expect(cache.get("k", load)).rejects.toBeInstanceOf(Soft);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("lets a per-call TTL override beat the per-error one", async () => {
    const cache = makeCache();
    const load = vi.fn().mockRejectedValue(new Soft("down"));

    await expect(cache.get("k", load, { errorTtlMs: 10 })).rejects.toThrow();
    vi.advanceTimersByTime(11);
    await expect(cache.get("k", load, { errorTtlMs: 10 })).rejects.toThrow();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not remember a failure it does not accept", async () => {
    const cache = makeCache();
    const load = vi.fn().mockRejectedValue(new Hard("bug"));

    await expect(cache.get("k", load)).rejects.toBeInstanceOf(Hard);
    await expect(cache.get("k", load)).rejects.toBeInstanceOf(Hard);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("drops entries by key prefix, including loads still in flight", async () => {
    const cache = makeCache();
    const a = vi.fn().mockResolvedValue("a");
    const b = vi.fn().mockResolvedValue("b");
    await cache.get("conn1:x", a);
    await cache.get("conn2:x", b);

    cache.deletePrefix("conn1:");
    await cache.get("conn1:x", a);
    await cache.get("conn2:x", b);

    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("evicts the oldest entry beyond its size bound", async () => {
    const cache = makeCache();
    const load = vi.fn().mockResolvedValue("v");
    for (const key of ["1", "2", "3", "4"]) await cache.get(key, load);
    expect(load).toHaveBeenCalledTimes(4);

    await cache.get("4", load);
    expect(load).toHaveBeenCalledTimes(4);
    await cache.get("1", load);
    expect(load).toHaveBeenCalledTimes(5);
  });
});

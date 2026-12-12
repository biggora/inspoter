import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { APP_TOOL_NAMES } from "@/lib/agents/integrations/catalog";
import {
  exposedToolNames,
  MCP_MAX_SCHEMA_BYTES,
  MCP_PREFIX_REGEX,
  normalizeCatalog,
  normalizeCatalogEntry,
  parseCatalog,
  parseEnabledTools,
  toolSchemaHash,
  withNameConflicts,
} from "@/lib/agents/integrations/mcp/naming";
import { managementAgentTools } from "@/lib/agents/management-tools";
import { ALL_TOOLS } from "@/lib/mcp/server";

const VALID = /^[a-zA-Z0-9_-]{1,64}$/;

function shuffled<T>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      createHash("md5")
        .update(String(a))
        .digest("hex")
        .localeCompare(createHash("md5").update(String(b)).digest("hex")) * -1,
  );
}

describe("MCP_PREFIX_REGEX", () => {
  it.each(["ab", "duenoted", "pod2", "abcdefghijkl"])("accepts %s", (v) => {
    expect(MCP_PREFIX_REGEX.test(v)).toBe(true);
  });
  it.each(["a", "Ab", "1ab", "a_b", "a-b", "abcdefghijklm", ""])(
    "rejects %s",
    (v) => {
      expect(MCP_PREFIX_REGEX.test(v)).toBe(false);
    },
  );
});

describe("exposedToolNames", () => {
  it("joins the prefix and the name with a double underscore", () => {
    const names = exposedToolNames("dn", ["list_tasks", "add-note"]);
    expect(names.get("list_tasks")).toBe("dn__list_tasks");
    expect(names.get("add-note")).toBe("dn__add-note");
  });

  it("replaces characters providers reject", () => {
    const names = exposedToolNames("dn", ["tasks.list", "a b/c", "é"]);
    expect(names.get("tasks.list")).toBe("dn__tasks_list");
    expect(names.get("a b/c")).toBe("dn__a_b_c");
    for (const exposed of names.values()) expect(exposed).toMatch(VALID);
  });

  it("keeps a name of exactly 64 characters as it is", () => {
    const name = "x".repeat(64 - "dn__".length);
    expect(exposedToolNames("dn", [name]).get(name)).toBe(`dn__${name}`);
  });

  it("truncates a longer name and adds a hash of the original", () => {
    const name = "y".repeat(200);
    const exposed = exposedToolNames("dn", [name]).get(name)!;
    const hex = createHash("sha256").update(name).digest("hex").slice(0, 6);
    expect(exposed).toHaveLength(64);
    expect(exposed.endsWith(`_${hex}`)).toBe(true);
    expect(exposed).toMatch(VALID);
  });

  it("suffixes every member of a collision, whatever the order", () => {
    const names = ["a.b", "a_b", "a b", "plain"];
    const result = exposedToolNames("dn", names);
    expect(result.get("plain")).toBe("dn__plain");
    const clashing = ["a.b", "a_b", "a b"].map((n) => result.get(n)!);
    expect(new Set(clashing).size).toBe(3);
    for (const exposed of clashing) {
      expect(exposed).toMatch(/^dn__a_b_[0-9a-f]{6}$/);
    }
    expect([...exposedToolNames("dn", shuffled(names))]).toEqual(
      expect.arrayContaining([...result]),
    );
    expect(exposedToolNames("dn", [...names].reverse()).get("a.b")).toBe(
      result.get("a.b"),
    );
  });

  it("is unique and valid for a mixed list, in any order", () => {
    const names = [
      "z".repeat(100),
      "z".repeat(101),
      "z".repeat(100) + "!",
      "s p",
      "s.p",
      "s_p",
      "s_p_" + createHash("sha256").update("s p").digest("hex").slice(0, 6),
    ];
    const forward = exposedToolNames("srv", names);
    const backward = exposedToolNames("srv", [...names].reverse());
    expect(new Set(forward.values()).size).toBe(names.length);
    for (const exposed of forward.values()) expect(exposed).toMatch(VALID);
    for (const name of names) {
      expect(backward.get(name)).toBe(forward.get(name));
    }
  });

  it("treats a repeated name as one tool", () => {
    expect(exposedToolNames("dn", ["a", "a"]).size).toBe(1);
  });

  it("never yields a name a native tool can have (no native name has __)", () => {
    const native = [
      ...ALL_TOOLS.map((tool) => tool.name),
      ...managementAgentTools.map((tool) => tool.name),
      ...APP_TOOL_NAMES,
    ];
    // Not vacuous: the guard must see the real catalogues.
    expect(native.length).toBeGreaterThan(20);
    for (const name of native) expect(name).not.toContain("__");
    const exposed = exposedToolNames("dn", ["list", "x".repeat(90)]);
    for (const name of exposed.values()) {
      expect(name).toContain("__");
      expect(native).not.toContain(name);
    }
  });
});

describe("toolSchemaHash", () => {
  const tool = {
    name: "list_tasks",
    description: "Lists tasks",
    inputSchema: {
      type: "object",
      properties: { a: { type: "string" }, b: { type: "number" } },
    },
  };

  it("is a sha256 hex digest", () => {
    expect(toolSchemaHash(tool)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("does not depend on key order, at any depth", () => {
    const reordered = {
      inputSchema: {
        properties: { b: { type: "number" }, a: { type: "string" } },
        type: "object",
      },
      description: "Lists tasks",
      name: "list_tasks",
    };
    expect(toolSchemaHash(reordered)).toBe(toolSchemaHash(tool));
  });

  it("drops undefined values", () => {
    expect(toolSchemaHash({ ...tool, description: undefined })).toBe(
      toolSchemaHash({ name: tool.name, inputSchema: tool.inputSchema }),
    );
  });

  it("changes with the description, the schema and the name", () => {
    const base = toolSchemaHash(tool);
    expect(
      toolSchemaHash({ ...tool, description: "Lists all tasks" }),
    ).not.toBe(base);
    expect(
      toolSchemaHash({
        ...tool,
        inputSchema: { ...tool.inputSchema, required: ["a"] },
      }),
    ).not.toBe(base);
    expect(toolSchemaHash({ ...tool, name: "list_task" })).not.toBe(base);
  });

  it("covers text past the display cap", () => {
    const long = "d".repeat(1000);
    expect(toolSchemaHash({ ...tool, description: long + "x" })).not.toBe(
      toolSchemaHash({ ...tool, description: long + "y" }),
    );
  });
});

describe("normalizeCatalogEntry", () => {
  const schema = { type: "object", properties: { a: { type: "string" } } };

  it("stores a normal tool as enableable", () => {
    const entry = normalizeCatalogEntry({
      name: "echo",
      description: "Echoes",
      inputSchema: schema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    });
    expect(entry).toEqual({
      name: "echo",
      description: "Echoes",
      inputSchema: schema,
      readOnlyHint: true,
      destructiveHint: false,
      schemaHash: toolSchemaHash({
        name: "echo",
        description: "Echoes",
        inputSchema: schema,
      }),
      enableable: true,
    });
  });

  it("keeps only boolean hints", () => {
    const entry = normalizeCatalogEntry({
      name: "t",
      inputSchema: schema,
      annotations: { readOnlyHint: "yes", destructiveHint: 1 },
    });
    expect(entry).not.toHaveProperty("readOnlyHint");
    expect(entry).not.toHaveProperty("destructiveHint");
  });

  it("truncates the displayed description but hashes the full one", () => {
    const description = "d".repeat(1500);
    const entry = normalizeCatalogEntry({
      name: "t",
      description,
      inputSchema: schema,
    });
    expect(entry.description).toHaveLength(1000);
    expect(entry.schemaHash).toBe(
      toolSchemaHash({ name: "t", description, inputSchema: schema }),
    );
  });

  it("drops a schema over 16 KB and makes the tool not enableable", () => {
    const big = {
      type: "object",
      properties: { p: { description: "q".repeat(MCP_MAX_SCHEMA_BYTES) } },
    };
    const entry = normalizeCatalogEntry({ name: "t", inputSchema: big });
    expect(entry).toMatchObject({
      inputSchema: null,
      enableable: false,
      reason: "SCHEMA_TOO_LARGE",
    });
    // The hash still covers the real schema, so growth is noticed.
    expect(entry.schemaHash).toBe(
      toolSchemaHash({ name: "t", inputSchema: big }),
    );
  });

  it("keeps a schema just under the limit", () => {
    const filler = "q".repeat(MCP_MAX_SCHEMA_BYTES - 100);
    const entry = normalizeCatalogEntry({
      name: "t",
      inputSchema: { type: "object", description: filler },
    });
    expect(entry.enableable).toBe(true);
    expect(entry.inputSchema).not.toBeNull();
  });

  it.each([
    ["", "empty"],
    ["n".repeat(129), "too long"],
  ])("marks a %s name as invalid", (name) => {
    const entry = normalizeCatalogEntry({ name, inputSchema: schema });
    expect(entry).toMatchObject({
      enableable: false,
      reason: "INVALID_NAME",
    });
    expect(entry.name.length).toBeLessThanOrEqual(128);
  });

  it("accepts a name of 128 characters", () => {
    expect(
      normalizeCatalogEntry({ name: "n".repeat(128), inputSchema: schema })
        .enableable,
    ).toBe(true);
  });
});

describe("normalizeCatalog and the stored parsers", () => {
  it("keeps the first of a repeated name", () => {
    const catalog = normalizeCatalog([
      { name: "a", description: "one", inputSchema: {} },
      { name: "a", description: "two", inputSchema: {} },
    ]);
    expect(catalog).toHaveLength(1);
    expect(catalog[0].description).toBe("one");
  });

  it("fails closed on malformed JSON columns", () => {
    expect(parseCatalog({ not: "an array" })).toEqual([]);
    expect(parseCatalog([{ name: 1 }])).toEqual([]);
    expect(parseEnabledTools("garbage")).toEqual([]);
    expect(
      parseEnabledTools([
        { name: "a", access: "ADMIN", schemaHash: "h", state: "ACTIVE" },
      ]),
    ).toEqual([]);
  });

  it("round-trips a valid catalog and allowlist", () => {
    const catalog = normalizeCatalog([{ name: "a", inputSchema: {} }]);
    expect(parseCatalog(JSON.parse(JSON.stringify(catalog)))).toEqual(catalog);
    const enabled = [
      { name: "a", access: "READ", schemaHash: "h", state: "ACTIVE" },
    ];
    expect(parseEnabledTools(enabled)).toEqual(enabled);
  });
});

describe("name conflicts that suffixing cannot separate (RV-B1-002)", () => {
  // A hostile server lists "a b" and "a.b" (same base) and then, for every
  // suffix length the clash loop would try, a tool literally named like the
  // suffixed form, so the loop never reaches a unique state.
  const hex = createHash("sha256").update("a b").digest("hex");
  const names = [
    "a b",
    "a.b",
    ...Array.from({ length: 8 }, (_, i) => `a_b_${hex.slice(0, 6 * (i + 1))}`),
  ];
  const catalog = normalizeCatalog(
    names.map((name) => ({ name, inputSchema: { type: "object" } })),
  );

  it("is a real clash for exposedToolNames", () => {
    const exposed = exposedToolNames("pp", names);
    expect(new Set(exposed.values()).size).toBeLessThan(names.length);
  });

  it("marks every tool still sharing a name as NAME_CONFLICT", () => {
    const marked = withNameConflicts("pp", catalog);
    const exposed = exposedToolNames("pp", names);
    const conflicting = marked.filter((e) => e.reason === "NAME_CONFLICT");
    expect(conflicting.length).toBeGreaterThanOrEqual(2);
    for (const entry of conflicting) expect(entry.enableable).toBe(false);
    // What stays enableable has a name no other tool has.
    const ok = marked.filter((e) => e.enableable);
    const values = ok.map((e) => exposed.get(e.name));
    expect(new Set(values).size).toBe(values.length);
    for (const entry of conflicting) {
      const shared = marked.filter(
        (e) => exposed.get(e.name) === exposed.get(entry.name),
      );
      expect(shared.length).toBeGreaterThan(1);
    }
  });

  it("leaves a clean catalog alone", () => {
    const clean = normalizeCatalog([
      { name: "a", inputSchema: {} },
      { name: "b", inputSchema: {} },
    ]);
    expect(withNameConflicts("pp", clean)).toEqual(clean);
  });
});

describe("hostile catalog text (RV-B1-005, RV-B1-008)", () => {
  it("replaces NUL in stored strings and keys, and hashes the raw text", () => {
    const raw = {
      name: "tool",
      description: "bad\u0000text",
      inputSchema: {
        type: "object",
        properties: { "k\u0000ey": { description: "x\u0000y" } },
      },
    };
    const entry = normalizeCatalogEntry(raw);
    expect(JSON.stringify(entry)).not.toContain("\\u0000");
    expect(JSON.stringify(entry)).not.toContain("\u0000");
    expect(entry.description).toBe("bad\uFFFDtext");
    expect(entry.inputSchema).toEqual({
      type: "object",
      properties: { "k\uFFFDey": { description: "x\uFFFDy" } },
    });
    expect(entry.schemaHash).toBe(toolSchemaHash(raw));
    expect(entry.enableable).toBe(true);
  });

  it("does not let a NUL in the name be enabled", () => {
    const entry = normalizeCatalogEntry({
      name: "a\u0000b",
      inputSchema: { type: "object" },
    });
    expect(entry).toMatchObject({
      name: "a\uFFFDb",
      enableable: false,
      reason: "INVALID_NAME",
    });
  });

  it("marks a non-object inputSchema INVALID_SCHEMA", () => {
    for (const inputSchema of [undefined, null, "str", 3, []]) {
      expect(normalizeCatalogEntry({ name: "t", inputSchema })).toMatchObject({
        inputSchema: null,
        enableable: false,
        reason: "INVALID_SCHEMA",
      });
    }
  });

  it("dedupes by the raw name, so a long name cannot shadow a valid one", () => {
    const valid = "n".repeat(128);
    const catalog = normalizeCatalog([
      { name: valid + "x", inputSchema: { type: "object" } },
      { name: valid, inputSchema: { type: "object" } },
    ]);
    expect(catalog).toHaveLength(1);
    expect(catalog[0]).toMatchObject({ name: valid, enableable: true });
  });

  it("collapses two long names cut to the same stored name, as not enableable", () => {
    const base = "m".repeat(128);
    const catalog = normalizeCatalog([
      { name: base + "1", inputSchema: { type: "object" } },
      { name: base + "2", inputSchema: { type: "object" } },
    ]);
    expect(catalog).toHaveLength(1);
    expect(catalog[0].enableable).toBe(false);
  });
});

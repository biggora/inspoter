import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Every file under src/app/api/v1 is a public route, and specs/openapi.json is
// what Settings → API documentation renders. A route missing from the spec is
// undocumented surface; a spec path with no route is a documented 404. Both
// directions are checked, route file by route file, without importing a route.

const ROOT = process.cwd();
const V1_DIR = path.join(ROOT, "src/app/api/v1");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

const spec = JSON.parse(
  fs.readFileSync(path.join(ROOT, "specs/openapi.json"), "utf8"),
) as { paths: Record<string, Record<string, unknown>> };

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return entry.name === "route.ts" ? [full] : [];
  });
}

function routePath(file: string): string {
  const segments = path
    .relative(path.join(ROOT, "src/app/api"), path.dirname(file))
    .split(path.sep)
    .map((segment) => segment.replace(/^\[(.+)\]$/, "{$1}"));
  return `/api/${segments.join("/")}`;
}

function exportedMethods(file: string): string[] {
  const source = fs.readFileSync(file, "utf8");
  return METHODS.filter((method) =>
    new RegExp(
      `export\\s+(?:async\\s+)?function\\s+${method}\\b|export\\s+const\\s+${method}\\b`,
    ).test(source),
  );
}

const routes = new Map(
  routeFiles(V1_DIR).map((file) => [routePath(file), exportedMethods(file)]),
);
const specV1 = Object.entries(spec.paths).filter(([name]) =>
  name.startsWith("/api/v1/"),
);

describe("/api/v1 route coverage", () => {
  it("finds the route files", () => {
    expect(routes.size).toBeGreaterThan(0);
  });

  it("documents every route file in specs/openapi.json", () => {
    const documented = new Set(specV1.map(([name]) => name));
    expect([...routes.keys()].filter((name) => !documented.has(name))).toEqual(
      [],
    );
  });

  it("has a route file for every documented /api/v1 path", () => {
    expect(
      specV1.map(([name]) => name).filter((name) => !routes.has(name)),
    ).toEqual([]);
  });

  it("documents exactly the methods each route exports", () => {
    for (const [name, item] of specV1) {
      const documented = Object.keys(item)
        .filter((key) => key !== "parameters")
        .map((key) => key.toUpperCase())
        .sort();
      expect(documented, name).toEqual([...(routes.get(name) ?? [])].sort());
    }
  });
});

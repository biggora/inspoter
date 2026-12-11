// Thin fetch wrapper for the /api/{categories,bookmarks} routes (frozen
// contract, plan.md §5.1; routes are backend-dev-owned, src/app/api/**).
// Mutation success re-fetches the Bookmarks server component's data via
// `router.refresh()` from the calling dialog — no client-held copy of the
// category/bookmark list (Simplicity First: no state management beyond
// useState).

import type { Bookmark } from "@/generated/prisma/client";
import type {
  BookmarkSearchFilters,
  CategoryWithBookmarks,
  FlatBookmark,
} from "@/lib/services/bookmarks";
import {
  getActiveWorkspaceId,
  WORKSPACE_HEADER_NAME,
} from "@/lib/client/active-workspace";

export class ApiError extends Error {
  fieldErrors?: Record<string, string>;
  /** Machine-readable code from `{ error: "CODE" }` bodies ("IMAGE_TOO_LARGE"…). */
  code?: string;

  constructor(
    message: string,
    fieldErrors?: Record<string, string>,
    code?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.fieldErrors = fieldErrors;
    this.code = code;
  }
}

interface ZodIssueLike {
  path?: Array<string | number>;
  message: string;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  // A multipart body needs the browser's own Content-Type (with boundary).
  const isMultipart = init?.body instanceof FormData;
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(isMultipart ? {} : { "Content-Type": "application/json" }),
      [WORKSPACE_HEADER_NAME]: getActiveWorkspaceId() ?? "",
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = "Something went wrong. Try again.";
    let fieldErrors: Record<string, string> | undefined;
    let code: string | undefined;
    try {
      const body = await res.json();
      if (typeof body?.error === "string") {
        message = body.error;
        code = body.error;
      } else if (Array.isArray(body?.error)) {
        // src/app/api/{categories,bookmarks}/**/route.ts 400 shape:
        // { error: ZodIssue[] } (plan.md §5.1).
        fieldErrors = {};
        for (const issue of body.error as ZodIssueLike[]) {
          const key = issue.path?.[0];
          if (typeof key === "string" && !fieldErrors[key]) {
            fieldErrors[key] = issue.message;
          }
        }
        message = (body.error as ZodIssueLike[])[0]?.message ?? message;
      }
    } catch {
      // Non-JSON error body — fall back to the generic message above.
    }
    throw new ApiError(message, fieldErrors, code);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface BookmarkInput {
  name: string;
  url: string;
  icon: string | null;
  color: string | null;
  description: string | null;
  categoryId: string;
}

export type BookmarkSearchParams = BookmarkSearchFilters & { limit?: number };

/** What POST/PATCH /api/categories answer with. */
export interface CategorySummary {
  id: string;
  name: string;
}

/** GET /api/bookmarks — one page of the flat list, `{ items, total }`. */
export interface BookmarkSearchResult {
  items: FlatBookmark[];
  total: number;
}

function searchQueryString(params: BookmarkSearchParams): string {
  const search = new URLSearchParams();
  if (params.query) search.set("query", params.query);
  if (params.categoryId) search.set("categoryId", params.categoryId);
  if (params.limit !== undefined) search.set("limit", String(params.limit));
  const query = search.toString();
  return query ? `?${query}` : "";
}

export const categoriesApi = {
  // The tree the Bookmarks server component renders. Dates arrive
  // JSON-serialized, as with every other client api module here.
  list: () => request<CategoryWithBookmarks[]>("/api/categories"),
  // Phase 4: `parentCategoryId` is optional (omitted/null = top-level).
  // `null` on rename explicitly clears an existing parent (promotes the
  // category back to top-level) — see renameCategory in bookmarks.ts.
  create: (name: string, parentCategoryId: string | null = null) =>
    request<CategorySummary>("/api/categories", {
      method: "POST",
      body: JSON.stringify({ name, parentCategoryId }),
    }),
  rename: (id: string, name: string, parentCategoryId: string | null = null) =>
    request<CategorySummary>(`/api/categories/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name, parentCategoryId }),
    }),
  remove: (id: string) =>
    request(`/api/categories/${id}`, { method: "DELETE" }),
  reorder: (order: string[]) =>
    request("/api/categories/reorder", {
      method: "PATCH",
      body: JSON.stringify({ order }),
    }),
};

export const bookmarksApi = {
  search: (params: BookmarkSearchParams = {}) =>
    request<BookmarkSearchResult>(`/api/bookmarks${searchQueryString(params)}`),
  create: (input: BookmarkInput) =>
    request<Bookmark>("/api/bookmarks", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  // Partial: PATCH /api/bookmarks/[id] parses with bookmarkUpdateSchema, where
  // every field is optional and an omitted one keeps its current value.
  update: (id: string, input: Partial<BookmarkInput>) =>
    request<Bookmark>(`/api/bookmarks/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  remove: (id: string) => request(`/api/bookmarks/${id}`, { method: "DELETE" }),
  reorder: (categories: { categoryId: string; bookmarkIds: string[] }[]) =>
    request("/api/bookmarks/reorder", {
      method: "PATCH",
      body: JSON.stringify({ categories }),
    }),
};

/** POST /api/images answers 201 `{ id, url }`; errors carry `ApiError.code`. */
export const bookmarkIconApi = {
  upload: (file: File) => {
    const body = new FormData();
    body.set("file", file);
    return request<{ id: string; url: string }>("/api/images", {
      method: "POST",
      body,
    });
  },
};

export const bookmarkFaviconApi = {
  suggest: (url: string) =>
    request<{ icon: string | null }>(
      `/api/bookmarks/favicon-suggest?url=${encodeURIComponent(url)}`,
    ),
};

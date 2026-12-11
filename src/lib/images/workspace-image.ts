// Workspace images: size limit and URL helpers shared by the upload route, the
// workspace-images service and the UI. Pure on purpose (no Node-only or
// database imports) so client code can import it too.
//
// An image is stored in the database and referenced from an entity (for
// example Bookmark.icon) as the relative path /api/images/<id>. Only that
// exact form is recognised.

export { detectNoteImageType as detectWorkspaceImageType } from "@/lib/notes/images";

export const WORKSPACE_IMAGE_MAX_BYTES = 524_288;

export const WORKSPACE_IMAGE_URL_PREFIX = "/api/images/";

export function workspaceImageUrl(id: string): string {
  return `${WORKSPACE_IMAGE_URL_PREFIX}${id}`;
}

// The id shape Prisma's cuid() default produces: "c" plus 24 base-36
// characters. Anchored on both ends, so a query string, fragment, traversal
// segment or trailing slash fails the match.
const WORKSPACE_IMAGE_URL_PATTERN = /^\/api\/images\/(c[a-z0-9]{24})$/;

export function isWorkspaceImageUrl(src: string): boolean {
  return WORKSPACE_IMAGE_URL_PATTERN.test(src);
}

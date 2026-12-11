import { NextResponse, type NextRequest } from "next/server";
import { requireOperator } from "@/lib/auth/dal";
import { toErrorResponse } from "@/lib/api/errors";
import { jsonResponse } from "@/lib/api/response";
import {
  isPosterFile,
  isPosterSize,
  loadPoster,
} from "@/lib/dashboards/integrations/seerr/poster";

interface RouteContext {
  params: Promise<{ size: string; file: string }>;
}

// A TMDB poster for the Seerr dashboard tile, fetched by Inspoter so the
// browser never talks to TMDB or the Seerr host (src/lib/dashboards/
// integrations/seerr/poster.ts). Session-authenticated rather than the
// X-Inspoter-Workspace header guard, like /api/images/<id>: a browser <img>
// cannot send custom headers, and a public TMDB poster belongs to no
// workspace — the check is there so the route is not an open image proxy.
// `size` is an allowlist and `file` one validated file name; the upstream host
// is fixed.
export async function GET(_request: NextRequest, { params }: RouteContext) {
  const authResult = await requireOperator().catch((error) =>
    toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { size, file } = await params;

  if (!isPosterSize(size) || !isPosterFile(file)) {
    return jsonResponse({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  try {
    const poster = await loadPoster(size, file);
    if (poster === null) {
      return jsonResponse({ error: "RESOURCE_NOT_FOUND" }, { status: 404 });
    }
    return new NextResponse(new Uint8Array(poster.bytes), {
      headers: {
        "Content-Type": poster.contentType,
        "Content-Length": String(poster.bytes.length),
        "X-Content-Type-Options": "nosniff",
        // Content-addressed upstream: a file name never changes its image.
        "Cache-Control": "private, max-age=604800, immutable",
      },
    });
  } catch {
    // Unreachable TMDB, a timeout or a non-image answer: the tile falls back
    // to its placeholder. Nothing upstream is echoed.
    return jsonResponse({ error: "UPSTREAM_UNAVAILABLE" }, { status: 502 });
  }
}

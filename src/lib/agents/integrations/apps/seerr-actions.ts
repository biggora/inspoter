import { z } from "zod";
import {
  REQUEST_STATUS,
  readSeerrMediaStatus,
} from "@/lib/agents/integrations/apps/seerr-tools";
import { redactPaths } from "@/lib/agents/integrations/apps/servarr-tools";
import {
  writeTool,
  type WriteOutcome,
} from "@/lib/agents/integrations/apps/write";
import { apiKeyHeaders } from "@/lib/dashboards/integrations/core/auth";
import { guardAuth } from "@/lib/dashboards/integrations/core/auth-latch";
import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { sessionKey } from "@/lib/dashboards/integrations/core/session";
import type { IntegrationResponse } from "@/lib/net/integration-fetch";

// The first agent write tool (plan sections 4.g and 6). It sends exactly one
// request, POST /api/v1/request, after reading the title's status. Never sent:
// is4k, serverId, profileId, rootFolder, languageProfileId, userId, ignoreQuota,
// and no X-API-User header, so Seerr uses its own defaults for the request.

const REFUSAL_MAX = 200;
const TITLE_DETAILS_MAX = 80;
// Bounds that keep a result well under the step payload cap, so the journal
// can always read it back.
const TITLE_MAX = 200;
const SEASONS_MAX = 100;
const POST_TIMEOUT_MS = 15_000;

const seasonsField = z.union([
  z.literal("all"),
  z
    .array(z.number().int().min(1))
    .min(1)
    .max(100)
    .refine((seasons) => new Set(seasons).size === seasons.length, {
      message: "seasons must be unique",
    }),
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Seerr's auth middleware answers 403 as `{ status, error }`; a policy refusal is `{ message }`. */
function isAuthRejection(response: IntegrationResponse): boolean {
  if (response.status === 401) return true;
  if (response.status !== 403) return false;
  const body = tryJson(response.text);
  return isRecord(body) && ("status" in body || "error" in body);
}

function sortedSeasons(seasons: number[] | "all"): number[] | "all" {
  return seasons === "all"
    ? "all"
    : [...new Set(seasons)].sort((a, b) => a - b);
}

type RequestArgs = {
  mediaType: "movie" | "tv";
  tmdbId: number;
  seasons?: number[] | "all";
};

async function createRequest(
  client: ConnectionClient,
  args: RequestArgs,
): Promise<WriteOutcome> {
  const { mediaType, tmdbId } = args;
  const label = client.connection.label;
  const key = sessionKey(client.connection.id, client.connection.revision);
  const uncertain: WriteOutcome = {
    posted: true,
    ok: false,
    result: { error: "UPSTREAM_UNCERTAIN", connection: label },
  };

  // Pre-check: do not ask Seerr for what it already has.
  let status;
  try {
    status = await readSeerrMediaStatus(client, mediaType, tmdbId);
  } catch (error) {
    const code =
      error instanceof IntegrationError && error.status === 404
        ? "MEDIA_NOT_FOUND"
        : error instanceof IntegrationError && error.status === 500
          ? "MEDIA_LOOKUP_FAILED"
          : null;
    if (!code) throw error;
    return {
      posted: false,
      ok: false,
      result: { error: code, connection: label },
    };
  }

  const title = status.title?.slice(0, TITLE_MAX) ?? null;
  const base = { mediaType, tmdbId, title, connection: label };
  const handled = (outcome: string, extra: Record<string, unknown> = {}) => ({
    ...base,
    outcome,
    ...extra,
  });
  const detailsFor = (what: string) =>
    `Seerr ${mediaType} ${tmdbId}${
      status.title ? ` "${status.title.slice(0, TITLE_DETAILS_MAX)}"` : ""
    }: ${what}`;
  const skip = (outcome: string): WriteOutcome => ({
    posted: false,
    ok: true,
    result: handled(outcome),
  });

  if (status.status === "AVAILABLE") return skip("already_available");
  if (mediaType === "movie") {
    if (
      ["PENDING", "PROCESSING", "PARTIALLY_AVAILABLE"].includes(status.status)
    )
      return skip("already_requested");
    if (status.status === "BLOCKLISTED") return skip("blocklisted");
  }

  // The one write. A thrown AUTH_FAILED latches the connection; everything
  // else thrown after dispatch leaves the request in doubt.
  const body =
    mediaType === "movie"
      ? { mediaType, mediaId: tmdbId }
      : { mediaType, mediaId: tmdbId, seasons: sortedSeasons(args.seasons!) };
  let response: IntegrationResponse;
  try {
    response = await guardAuth(key, async () => {
      const res = await client.request({
        method: "POST",
        path: "/api/v1/request",
        headers: apiKeyHeaders(client.connection.secret),
        json: body,
        acceptStatus: () => true,
        timeoutMs: POST_TIMEOUT_MS,
      });
      if (isAuthRejection(res)) throw new IntegrationError("AUTH_FAILED");
      return res;
    });
  } catch (error) {
    // These three mean nothing was sent (or nothing was created).
    if (
      error instanceof IntegrationError &&
      (error.code === "AUTH_FAILED" ||
        error.code === "HOST_BLOCKED" ||
        error.code === "CREDENTIALS_UNAVAILABLE")
    ) {
      return {
        posted: false,
        ok: false,
        result: { error: error.code, connection: label },
      };
    }
    return { ...uncertain, details: detailsFor("outcome unknown") };
  }

  const done = (outcome: string, extra?: Record<string, unknown>) => ({
    posted: true,
    ok: true,
    result: handled(outcome, extra),
    details: detailsFor(outcome),
  });

  if (response.status === 202 || response.status === 409) {
    return done("already_requested");
  }
  if (response.status === 403) {
    const refusal = tryJson(response.text);
    if (isRecord(refusal) && typeof refusal.message === "string") {
      return done("refused", {
        reason: redactPaths(refusal.message.trim().slice(0, REFUSAL_MAX)),
      });
    }
  }
  if (response.status === 201) {
    const created = tryJson(response.text);
    if (
      isRecord(created) &&
      typeof created.id === "number" &&
      typeof created.status === "number"
    ) {
      const seasons =
        mediaType === "tv" && Array.isArray(created.seasons)
          ? created.seasons
              .filter(isRecord)
              .map((season) => season.seasonNumber)
              .filter((n): n is number => typeof n === "number")
              .slice(0, SEASONS_MAX)
          : undefined;
      return done("requested", {
        request: {
          id: created.id,
          status: REQUEST_STATUS[created.status] ?? "UNKNOWN",
        },
        ...(seasons ? { seasons } : {}),
      });
    }
  }
  return { ...uncertain, details: detailsFor("outcome unknown") };
}

export const seerrRequestCreateTool = writeTool({
  name: "seerr_request_create",
  apps: ["SEERR"],
  description:
    'Request a movie or series in Seerr by TMDB id. A series needs `seasons` (a list of season numbers, or "all"); a movie takes none. Requests are made with Seerr\'s admin API key and are approved immediately; Seerr hands them to Radarr/Sonarr in the background, so a later failure is possible. Check seerr_media_status first. Outcomes: requested, already_requested, already_available, blocklisted, refused (with a reason). Error UPSTREAM_UNCERTAIN: the request may or may not have been created; do not retry it, look with seerr_requests_list instead.',
  fields: {
    mediaType: z.enum(["movie", "tv"]),
    tmdbId: z.number().int().min(1),
    seasons: seasonsField.optional(),
  },
  refine: (args) =>
    args.mediaType === "tv"
      ? args.seasons !== undefined
      : args.seasons === undefined,
  canonical: (args) => ({
    mediaType: args.mediaType,
    tmdbId: args.tmdbId,
    seasons: args.seasons === undefined ? null : sortedSeasons(args.seasons),
  }),
  execute: (client, args) => createRequest(client, args),
});

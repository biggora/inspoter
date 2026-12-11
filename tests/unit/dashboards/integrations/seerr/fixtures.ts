// Seerr API answers, shaped like Seerr 3.5.2's (checked against a live
// instance) with invented values: no real key, user name, email or avatar.
// The user objects deliberately carry the private fields the real API returns
// (email, tokens, avatar) so the tests can prove none of them reaches a payload.

export const REQUEST_COUNT = {
  total: 29,
  movie: 26,
  tv: 3,
  pending: 1,
  approved: 2,
  declined: 21,
  processing: 2,
  available: 0,
  completed: 5,
};

/** Overseerr 1.35 has no `completed`. */
export const REQUEST_COUNT_OVERSEERR = {
  total: 12,
  movie: 8,
  tv: 4,
  pending: 1,
  approved: 7,
  declined: 1,
  processing: 2,
  available: 5,
};

export const ISSUE_COUNT = {
  total: 3,
  video: 1,
  audio: 0,
  subtitles: 2,
  others: 0,
  open: 2,
  closed: 1,
};

const user = (id: number, displayName: string) => ({
  id,
  displayName,
  email: `user${id}@example.invalid`,
  plexToken: "PLEX-TOKEN-DO-NOT-LEAK",
  jellyfinAuthToken: "JELLYFIN-TOKEN-DO-NOT-LEAK",
  avatar: `/avatarproxy/${id}`,
  permissions: 2,
});

const media = (
  tmdbId: number,
  mediaType: "movie" | "tv",
  status: number,
  extra: Record<string, unknown> = {},
) => ({
  id: tmdbId + 10_000,
  tmdbId,
  tvdbId: null,
  mediaType,
  status,
  status4k: 1,
  downloadStatus: [],
  downloadStatus4k: [],
  ...extra,
});

export const REQUEST_PAGE = {
  pageInfo: { pages: 3, pageSize: 10, results: 23, page: 1 },
  results: [
    {
      id: 301,
      status: 1,
      type: "movie",
      is4k: false,
      createdAt: "2026-12-10T20:00:00.000Z",
      updatedAt: "2026-12-10T20:00:00.000Z",
      media: media(603, "movie", 2),
      requestedBy: user(4, "Alex"),
      modifiedBy: null,
      profileName: "HD-1080p",
      seasons: [],
    },
    {
      id: 300,
      status: 2,
      type: "tv",
      is4k: false,
      createdAt: "2026-12-09T08:30:00.000Z",
      updatedAt: "2026-12-09T09:00:00.000Z",
      media: media(1399, "tv", 4),
      requestedBy: user(5, "Sam"),
      modifiedBy: user(1, "Admin"),
      seasons: [{ id: 1, seasonNumber: 1, status: 2 }],
    },
    {
      // Same TMDB id in the movie namespace as the next row's series: two
      // different titles, two lookups.
      id: 299,
      status: 5,
      type: "movie",
      is4k: true,
      createdAt: "2026-12-01T12:00:00.000Z",
      updatedAt: "2026-12-02T12:00:00.000Z",
      media: media(7869, "movie", 1, { status4k: 5 }),
      requestedBy: { id: 6 },
    },
    {
      id: 298,
      status: 2,
      type: "tv",
      is4k: false,
      createdAt: "2026-11-30T12:00:00.000Z",
      updatedAt: "2026-11-30T12:00:00.000Z",
      media: media(7869, "tv", 3, {
        downloadStatus: [{ title: "Episode", size: 100, sizeLeft: 50 }],
      }),
      requestedBy: user(4, "Alex"),
    },
    {
      // A second request for an already-listed title: no extra lookup.
      id: 297,
      status: 3,
      type: "movie",
      is4k: false,
      createdAt: "2026-11-29T12:00:00.000Z",
      updatedAt: "2026-11-29T12:00:00.000Z",
      media: media(603, "movie", 1),
      requestedBy: user(5, "Sam"),
    },
    {
      id: 296,
      status: 2,
      type: "movie",
      is4k: false,
      createdAt: "2026-11-28T12:00:00.000Z",
      updatedAt: "2026-11-28T12:00:00.000Z",
      media: media(550, "movie", 5),
      requestedBy: user(5, "Sam"),
    },
  ],
};

/** /movie/{id} and /tv/{id}: the real bodies are up to ~117 KB (credits,
 *  related titles); a little of that noise is kept to prove it is dropped. */
export const MEDIA: Record<string, unknown> = {
  "movie/603": {
    id: 603,
    title: "The Matrix",
    posterPath: "/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg",
    releaseDate: "1999-03-30",
    overview: "A computer hacker learns about the true nature of reality.",
    credits: { cast: [{ name: "Someone", profilePath: "/x.jpg" }] },
  },
  "tv/1399": {
    id: 1399,
    name: "Game of Thrones",
    posterPath: "/1XS1oqL89opfnbLl8WnZY1O1uJx.jpg",
    firstAirDate: "2011-04-17",
  },
  "movie/7869": {
    id: 7869,
    title: "A Movie",
    posterPath: null,
    releaseDate: "",
  },
  "tv/7869": {
    id: 7869,
    name: "A Series",
    // Not a TMDB path: must never reach the browser.
    posterPath: "https://evil.example/poster.jpg",
    firstAirDate: "2004-01-01",
  },
  "movie/550": {
    id: 550,
    title: "Fight Club",
    posterPath: "/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg",
    releaseDate: "1999-10-15",
  },
};

export const AUTH_ME = {
  id: 1,
  email: "admin@example.invalid",
  displayName: "Admin",
  permissions: 2,
};

export const STATUS = {
  version: "3.5.2",
  commitTag: "v3.5.2",
  updateAvailable: false,
  commitsBehind: 0,
  restartRequired: false,
};

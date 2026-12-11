// AdGuard Home answers shaped like a live v1.0.1 instance (field set, types,
// 24 hourly buckets, fractional start_time, interval in ms, no
// replaced_safesearch series) — but every domain, client and count is
// invented. The real top lists are someone's browsing history and are never
// stored here.

export const STATUS = {
  version: "v1.0.1",
  language: "",
  dns_addresses: ["127.0.0.1", "192.0.2.10"],
  dns_port: 53,
  http_port: 80,
  protection_disabled_duration: 0,
  start_time: 1796575483715.7744,
  protection_enabled: true,
  dhcp_available: true,
  running: true,
};

export const STATUS_PAUSED = {
  ...STATUS,
  protection_enabled: false,
  protection_disabled_duration: 600_000,
};

export const STATUS_OFF = { ...STATUS, protection_enabled: false };

const hourly = (base: number) =>
  Array.from({ length: 24 }, (_, hour) => base + ((hour * 37) % 50));

const DNS_QUERIES = hourly(400);
const BLOCKED = hourly(60);

export const STATS = {
  time_units: "hours",
  num_dns_queries: 10_000,
  num_blocked_filtering: 1_500,
  num_replaced_safebrowsing: 30,
  num_replaced_safesearch: 20,
  num_replaced_parental: 10,
  avg_processing_time: 0.0076,
  top_queried_domains: [
    { "news.example.com": 900 },
    { "mail.example.org": 1_200 },
    { "cdn.example.net": 300 },
  ],
  top_blocked_domains: [
    { "ads.example.net": 600 },
    { "tracker.example.com": 400 },
    { "metrics.example.org": 120 },
    { "pixel.example.io": 60 },
  ],
  top_clients: [{ "192.0.2.20": 6_000 }, { "192.0.2.31": 4_000 }],
  top_upstreams_responses: [{ "https://dns.example/dns-query": 8_000 }],
  top_upstreams_avg_time: [{ "https://dns.example/dns-query": 0.021 }],
  dns_queries: DNS_QUERIES,
  blocked_filtering: BLOCKED,
  replaced_safebrowsing: Array.from({ length: 24 }, (_, i) =>
    i === 5 ? 2 : 0,
  ),
  replaced_parental: Array.from({ length: 24 }, (_, i) => (i === 5 ? 1 : 0)),
};

/** A one-hour window, as `?recent=3600000` answers on v1.0.1. */
export const STATS_ONE_HOUR = {
  ...STATS,
  num_dns_queries: 420,
  dns_queries: [420],
  blocked_filtering: [70],
  replaced_safebrowsing: [0],
  replaced_parental: [0],
};

/** A 30-day retention: days mode, the last bucket is today so far. */
export const STATS_DAYS = {
  ...STATS,
  time_units: "days",
  dns_queries: Array.from({ length: 30 }, () => 9_000),
  blocked_filtering: Array.from({ length: 30 }, () => 1_000),
  replaced_safebrowsing: Array.from({ length: 30 }, () => 0),
  replaced_parental: Array.from({ length: 30 }, () => 0),
};

/** No traffic yet: the window is there, every bucket is zero. */
export const STATS_EMPTY_TRAFFIC = {
  ...STATS,
  num_dns_queries: 0,
  num_blocked_filtering: 0,
  num_replaced_safebrowsing: 0,
  num_replaced_safesearch: 0,
  num_replaced_parental: 0,
  avg_processing_time: 0,
  top_queried_domains: [],
  top_blocked_domains: [],
  top_clients: [],
  dns_queries: Array.from({ length: 24 }, () => 0),
  blocked_filtering: Array.from({ length: 24 }, () => 0),
  replaced_safebrowsing: Array.from({ length: 24 }, () => 0),
  replaced_parental: Array.from({ length: 24 }, () => 0),
};

/** Legacy servers with statistics off: empty day arrays. */
export const STATS_LEGACY_EMPTY = {
  ...STATS_EMPTY_TRAFFIC,
  time_units: "days",
  dns_queries: [],
  blocked_filtering: [],
  replaced_safebrowsing: [],
  replaced_parental: [],
};

/** Junk an old or odd server might send: nothing here may throw. */
export const STATS_MALFORMED = {
  time_units: "weeks",
  num_dns_queries: "many",
  num_blocked_filtering: -5,
  top_blocked_domains: [
    { "ok.example.com": 5 },
    { "two.example.com": 1, "keys.example.com": 2 },
    { "nan.example.com": "x" },
    null,
  ],
  top_clients: null,
  dns_queries: [1, "2", 3],
};

export const STATS_CONFIG = {
  ignored: [],
  interval: 86_400_000,
  enabled: true,
  ignored_enabled: false,
};

export const STATS_CONFIG_DISABLED = { ...STATS_CONFIG, enabled: false };

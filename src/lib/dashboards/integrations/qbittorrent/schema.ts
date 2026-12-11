import { z } from "zod";
import { integrationConfigSchema } from "@/lib/dashboards/integrations/core/config";
import {
  QBITTORRENT_DEFAULTS,
  QBITTORRENT_FILTERS,
  QBITTORRENT_LIMIT_MAX,
  QBITTORRENT_SORTS,
} from "@/lib/dashboards/integrations/qbittorrent/types";

// Config of a qBittorrent widget: the shared `title` and `connectionId` plus
// the list and footer options. Every option has a default so `{}` (a widget
// fresh from the picker) and every stored config keep parsing.
export const qbittorrentConfigSchema = integrationConfigSchema({
  showTorrents: z.boolean().default(QBITTORRENT_DEFAULTS.showTorrents),
  filter: z.enum(QBITTORRENT_FILTERS).default(QBITTORRENT_DEFAULTS.filter),
  sort: z.enum(QBITTORRENT_SORTS).default(QBITTORRENT_DEFAULTS.sort),
  descending: z.boolean().default(QBITTORRENT_DEFAULTS.descending),
  hideCompleted: z.boolean().default(QBITTORRENT_DEFAULTS.hideCompleted),
  showFooter: z.boolean().default(QBITTORRENT_DEFAULTS.showFooter),
  limit: z
    .number()
    .int()
    .min(1)
    .max(QBITTORRENT_LIMIT_MAX)
    .default(QBITTORRENT_DEFAULTS.limit),
});

export type QbittorrentConfig = z.infer<typeof qbittorrentConfigSchema>;

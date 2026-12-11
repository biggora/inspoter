import type { AppIntegration } from "@/generated/prisma/client";
import * as appConnectionsService from "@/lib/services/app-connections";
import * as bookmarksService from "@/lib/services/bookmarks";
import * as kanbanService from "@/lib/services/kanban";
import * as mailAccountsService from "@/lib/services/mail-accounts";
import * as messagesService from "@/lib/services/messages";
import * as serversService from "@/lib/services/servers";
import * as servicesService from "@/lib/services/services";

// The option lists the widget configuration dialogs offer: which bookmark
// category, which services, which server, which mailbox, which message
// channels. Loaded once with the dashboard page rather than fetched per dialog,
// because all the lists are small and the dialogs must open instantly.
//
// Ids only, plus a display name — nothing here is widget data, so this never
// grows into a second copy of resolveWidgetData().

export interface WidgetTargetOption {
  id: string;
  name: string;
}

/** A channel carries its category, so the settings form can narrow the
 *  checkbox list to the category the operator picked. */
export interface WidgetChannelOption extends WidgetTargetOption {
  categoryId: string;
}

/** Same idea for kanban: a column is only offered once its board is picked. */
export interface WidgetKanbanColumnOption extends WidgetTargetOption {
  boardId: string;
}

/** A saved app connection, offered by the app widgets' connection picker. */
export interface WidgetAppConnectionOption extends WidgetTargetOption {
  app: AppIntegration;
}

export interface WidgetTargets {
  bookmarkCategories: WidgetTargetOption[];
  services: WidgetTargetOption[];
  servers: WidgetTargetOption[];
  mailAccounts: WidgetTargetOption[];
  messageCategories: WidgetTargetOption[];
  messageChannels: WidgetChannelOption[];
  kanbanBoards: WidgetTargetOption[];
  kanbanColumns: WidgetKanbanColumnOption[];
  appConnections: WidgetAppConnectionOption[];
}

export async function listConfigurableTargets(
  workspaceId: string,
): Promise<WidgetTargets> {
  const [
    categories,
    services,
    servers,
    mailAccounts,
    messageCategories,
    kanbanBoards,
    appConnections,
  ] = await Promise.all([
    bookmarksService.list(workspaceId),
    servicesService.list(workspaceId),
    serversService.listLocalServerMetrics(workspaceId),
    mailAccountsService.listAccounts(workspaceId),
    messagesService.listCategories(workspaceId),
    kanbanService.listBoards(workspaceId),
    appConnectionsService.listOptions(workspaceId),
  ]);

  // Boards are listed with their columns so the config dialog can narrow the
  // column select the moment a board is chosen, without a second request.
  const kanbanColumns: WidgetKanbanColumnOption[] = [];
  for (const summary of kanbanBoards) {
    const board = await kanbanService.getBoard(workspaceId, summary.id);
    for (const column of board?.columns ?? []) {
      kanbanColumns.push({
        id: column.id,
        name: column.name,
        boardId: summary.id,
      });
    }
  }

  // Subcategories are offered too, prefixed with their parent, so "Prod / DB"
  // is selectable and unambiguous.
  const bookmarkCategories: WidgetTargetOption[] = [];
  for (const category of categories) {
    bookmarkCategories.push({ id: category.id, name: category.name });
    for (const child of category.childCategories) {
      bookmarkCategories.push({
        id: child.id,
        name: `${category.name} / ${child.name}`,
      });
    }
  }

  return {
    bookmarkCategories,
    services: services.map((service) => ({
      id: service.id,
      name: service.name,
    })),
    servers: servers.map((server) => ({
      id: server.localServerId,
      name: server.name,
    })),
    mailAccounts: mailAccounts.map((account) => ({
      id: account.id,
      name: account.name,
    })),
    messageCategories: messageCategories.map((category) => ({
      id: category.id,
      name: category.name,
    })),
    messageChannels: messageCategories.flatMap((category) =>
      category.channels.map((channel) => ({
        id: channel.id,
        name: channel.name,
        categoryId: category.id,
      })),
    ),
    kanbanBoards: kanbanBoards.map((board) => ({
      id: board.id,
      name: board.name,
    })),
    kanbanColumns,
    appConnections: appConnections.map((connection) => ({
      id: connection.id,
      name: connection.label,
      app: connection.app,
    })),
  };
}

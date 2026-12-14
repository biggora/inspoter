"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { LoadingRegion } from "@/components/ui/loading";
import { TableSkeleton } from "@/components/ui/skeletons";
import { Spinner } from "@/components/ui/spinner";
import { StatusIndicator } from "@/components/ui/status-indicator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { McpServerDialog } from "./mcp-server-dialog";
import { McpServerToolsDialog } from "./mcp-server-tools-dialog";
import {
  ApiError,
  isMcpMessageCode,
  mcpServersApi,
  type McpServerDto,
} from "./mcp-servers-api";

type DialogState =
  | { mode: "create" }
  | { mode: "edit"; server: McpServerDto }
  | { mode: "tools"; server: McpServerDto };

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// Settings > Integrations > External MCP servers — other people's MCP servers
// whose tools the in-app assistant may call. Not Inspoter's own /api/mcp. A
// section rather than a page: it sits under the app connections.
export function McpServersView() {
  const t = useTranslations("integrations.mcp");
  const [servers, setServers] = useState<McpServerDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogState, setDialogState] = useState<DialogState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<McpServerDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  // The outcome of the last check, for the live region below the table.
  const [checkMessage, setCheckMessage] = useState("");

  const load = useCallback(() => {
    return mcpServersApi
      .list()
      .then((data) => {
        setServers(data);
        setError(null);
      })
      .catch(() => setError(t("loadError")))
      .finally(() => setLoading(false));
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  function reasonOf(code: string | null): string {
    return isMcpMessageCode(code) ? t(`errors.${code}`) : t("checkError");
  }

  async function runCheck(server: McpServerDto) {
    setCheckingId(server.id);
    setCheckMessage(t("checkingLabel"));
    try {
      const result = await mcpServersApi.refresh(server.id);
      if (result.ok) {
        const message = t("checkOkToast", {
          label: server.label,
          count: result.server.toolCount,
        });
        setCheckMessage(message);
        toast.success(message);
      } else {
        const message = t("checkFailedToast", {
          label: server.label,
          reason: reasonOf(result.code),
        });
        setCheckMessage(message);
        toast.error(message);
      }
    } catch (err) {
      const message =
        err instanceof ApiError && isMcpMessageCode(err.code)
          ? t(`errors.${err.code}`)
          : t("checkError");
      setCheckMessage(message);
      toast.error(message);
    } finally {
      setCheckingId(null);
      void load();
    }
  }

  async function handleDeleteConfirm() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await mcpServersApi.remove(deleteTarget.id);
      toast.success(t("deletedToast"));
      setDeleteTarget(null);
      void load();
    } catch {
      toast.error(t("deleteError"));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section
      aria-labelledby="mcp-servers-title"
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col items-stretch gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2
            id="mcp-servers-title"
            className="text-lg font-semibold text-foreground"
          >
            {t("title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("description")}</p>
          <p className="text-sm text-muted-foreground">{t("apiNote")}</p>
        </div>
        <Button
          size="sm"
          className="sm:shrink-0"
          onClick={() => setDialogState({ mode: "create" })}
        >
          <Icon name="ri-add-line" aria-hidden data-icon="inline-start" />
          {t("addButton")}
        </Button>
      </div>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <LoadingRegion>
          <TableSkeleton rows={2} />
        </LoadingRegion>
      ) : servers.length === 0 ? (
        <EmptyState
          icon="ri-server-line"
          title={t("emptyTitle")}
          description={t("emptyDescription")}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("headers.name")}</TableHead>
              <TableHead>{t("headers.address")}</TableHead>
              <TableHead>{t("headers.status")}</TableHead>
              <TableHead>{t("headers.tools")}</TableHead>
              <TableHead>{t("headers.assistant")}</TableHead>
              <TableHead className="text-right">
                {t("headers.actions")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {servers.map((server) => (
              <TableRow key={server.id}>
                <TableCell className="font-medium text-foreground">
                  <span className="flex flex-col">
                    {server.label}
                    <span className="font-mono text-xs font-normal text-muted-foreground">
                      {server.prefix}__
                    </span>
                  </span>
                </TableCell>
                <TableCell className="max-w-48 truncate font-mono text-muted-foreground">
                  {hostOf(server.url)}
                </TableCell>
                <TableCell>
                  {server.isValid === null ? (
                    <StatusIndicator
                      variant="outline"
                      label={t("status.unchecked")}
                    />
                  ) : server.isValid ? (
                    <StatusIndicator variant="success" label={t("status.ok")} />
                  ) : (
                    <StatusIndicator
                      variant="error"
                      label={t("statusFailedWithReason", {
                        reason: reasonOf(server.lastError),
                      })}
                    />
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  <span className="flex flex-wrap items-center gap-2">
                    {t("toolsSummary", {
                      enabled: server.enabledCount,
                      total: server.toolCount,
                    })}
                    {server.changedCount > 0 && (
                      <Badge variant="warning">
                        {t("changedBadge", { count: server.changedCount })}
                      </Badge>
                    )}
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {t(`dialog.agentAccess.${server.agentAccess}`)}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={checkingId !== null}
                      aria-label={t("checkAria", { label: server.label })}
                      onClick={() => runCheck(server)}
                    >
                      {checkingId === server.id ? (
                        <>
                          <Spinner data-icon="inline-start" aria-hidden />
                          {t("checkingLabel")}
                        </>
                      ) : (
                        t("checkButton")
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("toolsAria", { label: server.label })}
                      onClick={() => setDialogState({ mode: "tools", server })}
                    >
                      {t("toolsButton")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("editAria", { label: server.label })}
                      onClick={() => setDialogState({ mode: "edit", server })}
                    >
                      <Icon
                        name="ri-edit-line"
                        aria-hidden
                        className="text-base"
                      />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("deleteAria", { label: server.label })}
                      onClick={() => setDeleteTarget(server)}
                    >
                      <Icon
                        name="ri-delete-bin-line"
                        aria-hidden
                        className="text-base"
                      />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {/* Screen readers hear the outcome of a check even if the toast is gone. */}
      <p role="status" aria-live="polite" className="sr-only">
        {checkMessage}
      </p>

      {dialogState && dialogState.mode !== "tools" && (
        <McpServerDialog
          open
          onOpenChange={(open) => !open && setDialogState(null)}
          existing={dialogState.mode === "edit" ? dialogState.server : null}
          onStale={() => void load()}
          onSaved={(saved) => {
            void load();
            // A saved server is checked straight away: that is what turns
            // "never checked" into a status and fills in its tool list.
            void runCheck(saved);
          }}
        />
      )}

      {dialogState?.mode === "tools" && (
        <McpServerToolsDialog
          open
          onOpenChange={(open) => !open && setDialogState(null)}
          server={dialogState.server}
          onChanged={() => void load()}
        />
      )}

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("deleteConfirmTitle", { label: deleteTarget?.label ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("deleteConfirmDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancelButton")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={handleDeleteConfirm}
              disabled={deleting}
            >
              {deleting ? t("deletingLabel") : t("deleteButton")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

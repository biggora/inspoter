"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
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
import { StatusIndicator } from "@/components/ui/status-indicator";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  isIntegrationErrorCode,
  type IntegrationErrorCode,
} from "@/lib/dashboards/integrations/core/errors";
import { APP_META } from "@/lib/dashboards/integrations/meta";
import {
  appConnectionsApi,
  type AppConnectionDto,
} from "./app-connections-api";
import { AppConnectionDialog } from "./app-connection-dialog";

type DialogState =
  { mode: "create" } | { mode: "edit"; connection: AppConnectionDto };

// Settings > App connections — the addresses and credentials of the self-hosted
// apps that dashboard widgets read. Client-fetched like the provider
// credentials page: the list carries masked hints only, so there is nothing to
// hand over from a server component.
export function AppConnectionsView() {
  const t = useTranslations("integrations.connections");
  const tErrors = useTranslations("integrations.errors");
  const [connections, setConnections] = useState<AppConnectionDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogState, setDialogState] = useState<DialogState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AppConnectionDto | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const load = useCallback(() => {
    return appConnectionsApi
      .list()
      .then((data) => {
        setConnections(data);
        setError(null);
      })
      .catch(() => setError(t("loadError")))
      .finally(() => setLoading(false));
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  function reasonOf(code: IntegrationErrorCode | string | null): string {
    return isIntegrationErrorCode(code) ? tErrors(code) : t("testError");
  }

  async function runTest(connection: AppConnectionDto) {
    setTestingId(connection.id);
    try {
      const result = await appConnectionsApi.test(connection.id);
      setConnections((prev) =>
        prev.map((entry) =>
          entry.id === connection.id ? result.connection : entry,
        ),
      );
      if (!result.ok) {
        toast.error(
          t("testFailedToast", {
            label: connection.label,
            reason: reasonOf(result.errorCode),
          }),
        );
      } else if (!result.authVerified) {
        toast.success(t("testReachedToast", { label: connection.label }));
      } else if (result.version) {
        toast.success(
          t("testOkVersionToast", {
            label: connection.label,
            version: result.version,
          }),
        );
      } else {
        toast.success(t("testOkToast", { label: connection.label }));
      }
    } catch {
      toast.error(t("testError"));
    } finally {
      setTestingId(null);
    }
  }

  async function handleDeleteConfirm() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await appConnectionsApi.remove(deleteTarget.id);
      toast.success(t("deletedToast"));
      setDeleteTarget(null);
      load();
    } catch {
      toast.error(t("deleteError"));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <PageBody>
      <PageHeader
        title={t("title")}
        description={t("description")}
        back={{ href: "/settings", label: t("backToSettings") }}
        actions={
          <Button size="sm" onClick={() => setDialogState({ mode: "create" })}>
            <Icon name="ri-add-line" aria-hidden data-icon="inline-start" />
            {t("addButton")}
          </Button>
        }
      />

      <p className="text-sm text-muted-foreground">{t("apiNote")}</p>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <LoadingRegion>
          <TableSkeleton rows={3} />
        </LoadingRegion>
      ) : connections.length === 0 ? (
        <EmptyState
          icon="ri-plug-line"
          title={t("emptyTitle")}
          description={t("emptyDescription")}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("headers.app")}</TableHead>
              <TableHead>{t("headers.name")}</TableHead>
              <TableHead>{t("headers.address")}</TableHead>
              <TableHead>{t("headers.key")}</TableHead>
              <TableHead>{t("headers.status")}</TableHead>
              <TableHead className="text-right">
                {t("headers.actions")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {connections.map((connection) => {
              const meta = APP_META[connection.app];
              return (
                <TableRow key={connection.id}>
                  <TableCell className="font-medium text-foreground">
                    <span className="flex items-center gap-2">
                      <Icon
                        name={meta.icon}
                        aria-hidden
                        className="text-muted-foreground"
                      />
                      {meta.label}
                    </span>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    <span className="flex flex-wrap items-center gap-2">
                      {connection.label}
                      {connection.agentAccess !== "NONE" && (
                        <Badge variant="outline">
                          {t("agentAccessBadge", {
                            level: t(
                              `dialog.agentAccess.${connection.agentAccess}`,
                            ),
                          })}
                        </Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-64 truncate font-mono text-muted-foreground">
                    {connection.baseUrl}
                  </TableCell>
                  <TableCell className="font-mono text-muted-foreground">
                    {connection.maskedHint || "—"}
                  </TableCell>
                  <TableCell>
                    {connection.isValid === null ? (
                      <StatusIndicator
                        variant="outline"
                        label={t("status.unchecked")}
                      />
                    ) : connection.isValid ? (
                      <StatusIndicator
                        variant="success"
                        label={t("status.ok")}
                      />
                    ) : (
                      <StatusIndicator
                        variant="error"
                        label={t("statusFailedWithReason", {
                          reason: reasonOf(connection.lastError),
                        })}
                      />
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={testingId !== null}
                        aria-label={t("testAria", { label: connection.label })}
                        onClick={() => runTest(connection)}
                      >
                        {testingId === connection.id ? (
                          <>
                            <Spinner data-icon="inline-start" aria-hidden />
                            {t("testingLabel")}
                          </>
                        ) : (
                          t("testButton")
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("editAria")}
                        onClick={() =>
                          setDialogState({ mode: "edit", connection })
                        }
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
                        aria-label={t("deleteAria")}
                        onClick={() => setDeleteTarget(connection)}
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
              );
            })}
          </TableBody>
        </Table>
      )}

      {dialogState && (
        <AppConnectionDialog
          open
          onOpenChange={(open) => !open && setDialogState(null)}
          existing={dialogState.mode === "edit" ? dialogState.connection : null}
          onSaved={(saved) => {
            load();
            // A saved connection is tested straight away: the operator wants
            // to know whether the address and credentials work, and the answer
            // is what makes the status column mean something.
            void runTest(saved);
          }}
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
    </PageBody>
  );
}

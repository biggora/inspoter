"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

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
import {
  deleteLocalServer,
  ServerNotFoundError,
  type AgentOnlyServerDto,
} from "./api";

interface DeleteServerDialogProps {
  server: AgentOnlyServerDto | null;
  onOpenChange: (open: boolean) => void;
  onDeleted: (localServerId: string) => void;
}

// Agent-only servers only: a provider server is reconciled from the provider's
// inventory, so deleting it here would just bring it back.
export function DeleteServerDialog({
  server,
  onOpenChange,
  onDeleted,
}: DeleteServerDialogProps) {
  const t = useTranslations("servers");
  const [submitting, setSubmitting] = useState(false);

  async function handleConfirm() {
    if (!server) return;
    setSubmitting(true);
    try {
      await deleteLocalServer(server.localServerId);
    } catch (error) {
      // Already gone is the outcome the operator asked for.
      if (!(error instanceof ServerNotFoundError)) {
        toast.error(t("deleteServerError"));
        setSubmitting(false);
        return;
      }
    }
    toast.success(t("serverDeletedToast", { name: server.name }));
    setSubmitting(false);
    onDeleted(server.localServerId);
  }

  return (
    <AlertDialog open={server !== null} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("deleteServerTitle", { name: server?.name ?? "" })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("deleteServerDescription")}
          </AlertDialogDescription>
          {server?.metrics.state === "live" && (
            <p className="text-sm font-medium text-foreground-900">
              {t("deleteServerLiveWarning")}
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancelButton")}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={handleConfirm}
            disabled={submitting}
          >
            {submitting ? t("deletingServer") : t("deleteServerConfirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

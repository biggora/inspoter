"use client";

import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { useRouter } from "@/i18n/navigation";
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
import { ApiError } from "./api";

// The 409 flow of FR-AGT-007 (plan §5.f). While an API token's prompt edit
// waits for review, the server refuses actions that would let that text run
// with more access or on its own unless the request carries
// `acknowledgeTokenEdit` and the date of the edit the operator was shown. The
// client never decides what counts as widening: it sends the request as is
// and reacts to the code.

export const TOKEN_EDIT_UNREVIEWED = "AGENT_TOKEN_EDIT_UNREVIEWED";

export interface TokenEditAck {
  acknowledgeTokenEdit: true;
  expectedTokenPromptEditAt: string;
}

/** The slice of AgentSummary.tokenPromptEdit the guard reads. */
export interface TokenPromptEditState {
  at: Date | string;
  pending: boolean;
}

export type GuardedResult<T> =
  { status: "done"; value: T } | { status: "stopped" };

function isUnreviewed(err: unknown): boolean {
  return err instanceof ApiError && err.code === TOKEN_EDIT_UNREVIEWED;
}

// The route sends the date as an ISO string; the server matches it to the
// millisecond, so a Date prop and a JSON string both go through the same
// normalisation.
export function tokenEditAt(at: Date | string): string {
  return new Date(at).toISOString();
}

/**
 * `guard(send)` runs `send()` first, without acknowledgement:
 * - 409 while the local data shows a pending edit: asks the operator, then
 *   runs `send(ack)` once;
 * - 409 without a pending edit: the data is stale, so it reloads and stops;
 * - 409 on the acknowledged request: the token rewrote the text again, so it
 *   toasts, reloads and stops.
 * Any other error is rethrown for the caller to report. `stopped` means the
 * caller must not report success; `onStopped` lets a dialog close, because its
 * snapshot of the agent is stale.
 */
export function useTokenEditGuard(
  edit: TokenPromptEditState | null | undefined,
  onStopped?: () => void,
) {
  const t = useTranslations("agents");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const answer = useRef<((confirmed: boolean) => void) | null>(null);

  function settle(confirmed: boolean) {
    const resolve = answer.current;
    answer.current = null;
    setOpen(false);
    resolve?.(confirmed);
  }

  function ask(): Promise<boolean> {
    return new Promise((resolve) => {
      answer.current = resolve;
      setOpen(true);
    });
  }

  function stop(reload: boolean): GuardedResult<never> {
    if (reload) toast.error(t("tokenEditChangedReload"));
    router.refresh();
    onStopped?.();
    return { status: "stopped" };
  }

  async function guard<T>(
    send: (ack?: TokenEditAck) => Promise<T>,
  ): Promise<GuardedResult<T>> {
    // What the screen showed when the request went out.
    const shownAt = edit?.pending ? tokenEditAt(edit.at) : null;
    try {
      return { status: "done", value: await send() };
    } catch (err) {
      if (!isUnreviewed(err)) throw err;
      if (shownAt === null) return stop(false);
    }
    if (!(await ask())) return { status: "stopped" };
    try {
      const value = await send({
        acknowledgeTokenEdit: true,
        expectedTokenPromptEditAt: shownAt,
      });
      return { status: "done", value };
    } catch (err) {
      if (isUnreviewed(err)) return stop(true);
      throw err;
    }
  }

  const dialog: ReactNode = (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) settle(false);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("confirmTokenEditTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("confirmTokenEditBody")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancelButton")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => settle(true)}>
            {t("confirmTokenEditAction")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { guard, dialog };
}

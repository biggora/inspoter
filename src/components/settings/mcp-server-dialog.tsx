"use client";

import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import type { AssistantAccess } from "@/generated/prisma/client";
import {
  ApiError,
  isMcpMessageCode,
  mcpServersApi,
  type McpServerDto,
  type UpdateMcpServerInput,
} from "./mcp-servers-api";

// Add / edit one external MCP server. On edit an untouched token keeps the
// stored one (the form never receives it, only a masked hint) and only the
// fields that changed are sent.

const ACCESS_LEVELS: AssistantAccess[] = ["NONE", "READ", "WRITE"];

interface McpServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing: McpServerDto | null;
  /** Called with the saved server, so the caller can check it. */
  onSaved: (server: McpServerDto) => void;
  /** The row changed under the form (409 MCP_TOOL_CHANGED); reload the list. */
  onStale?: () => void;
}

export function McpServerDialog({
  open,
  onOpenChange,
  existing,
  onSaved,
  onStale,
}: McpServerDialogProps) {
  const t = useTranslations("integrations.mcp");
  const tDialog = useTranslations("integrations.mcp.dialog");
  const baseId = useId();
  const [label, setLabel] = useState(existing?.label ?? "");
  const [prefix, setPrefix] = useState(existing?.prefix ?? "");
  const [url, setUrl] = useState(existing?.url ?? "");
  const [token, setToken] = useState("");
  const [headerName, setHeaderName] = useState(existing?.headerName ?? "");
  const [allowInsecureTls, setAllowInsecureTls] = useState(
    existing?.allowInsecureTls ?? false,
  );
  const [agentAccess, setAgentAccess] = useState<AssistantAccess>(
    existing?.agentAccess ?? "NONE",
  );
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const editing = existing !== null;
  const urlChanged = existing !== null && url.trim() !== existing.url;
  const accessItems = Object.fromEntries(
    ACCESS_LEVELS.map((value) => [value, tDialog(`agentAccess.${value}`)]),
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setErrors({});
    try {
      let saved: McpServerDto;
      if (existing) {
        const changes: UpdateMcpServerInput = {
          ...(label !== existing.label ? { label } : {}),
          ...(prefix !== existing.prefix ? { prefix } : {}),
          ...(url.trim() !== existing.url ? { url: url.trim() } : {}),
          ...(headerName !== (existing.headerName ?? "") ? { headerName } : {}),
          ...(allowInsecureTls !== existing.allowInsecureTls
            ? { allowInsecureTls }
            : {}),
          ...(agentAccess !== existing.agentAccess ? { agentAccess } : {}),
          // A blank token keeps the saved one; the API rejects an empty token.
          ...(token ? { token } : {}),
        };
        if (Object.keys(changes).length === 0) {
          onOpenChange(false);
          return;
        }
        saved = await mcpServersApi.update(existing.id, changes);
      } else {
        saved = await mcpServersApi.create({
          label,
          prefix,
          url: url.trim(),
          token,
          allowInsecureTls,
          agentAccess,
          ...(headerName ? { headerName } : {}),
        });
      }
      toast.success(t("savedToast"));
      onOpenChange(false);
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && err.code === "MCP_TOKEN_REQUIRED") {
        setErrors({ token: t("errors.MCP_TOKEN_REQUIRED") });
      } else if (
        err instanceof ApiError &&
        err.code === "MCP_TOKEN_IS_INSPOTER_TOKEN"
      ) {
        setErrors({ token: t("errors.MCP_TOKEN_IS_INSPOTER_TOKEN") });
      } else if (
        err instanceof ApiError &&
        err.code === "MCP_PREFIX_CONFLICT"
      ) {
        setErrors({ prefix: t("errors.MCP_PREFIX_CONFLICT") });
      } else if (err instanceof ApiError && err.code === "MCP_TOOL_CHANGED") {
        // A concurrent edit or a finished check: not about one field.
        setErrors({ global: tDialog("changedConcurrently") });
        onStale?.();
      } else if (err instanceof ApiError && err.status === 503) {
        setErrors({ global: t("encryptionMissing") });
      } else if (
        err instanceof ApiError &&
        err.fieldErrors &&
        Object.keys(err.fieldErrors).length > 0
      ) {
        setErrors(err.fieldErrors);
      } else {
        setErrors({
          global:
            err instanceof ApiError && isMcpMessageCode(err.code)
              ? t(`errors.${err.code}`)
              : t("saveError"),
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editing ? tDialog("editTitle") : tDialog("createTitle")}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={handleSubmit}
          noValidate
          className="flex flex-col gap-4"
        >
          <FieldGroup>
            <Field data-invalid={!!errors.label || undefined}>
              <FieldLabel htmlFor={`${baseId}-label`}>
                {tDialog("labelLabel")}
              </FieldLabel>
              <Input
                id={`${baseId}-label`}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder={tDialog("labelPlaceholder")}
                aria-invalid={!!errors.label || undefined}
              />
              <FieldError>{errors.label}</FieldError>
            </Field>

            <Field data-invalid={!!errors.prefix || undefined}>
              <FieldLabel htmlFor={`${baseId}-prefix`}>
                {tDialog("prefixLabel")}
              </FieldLabel>
              <Input
                id={`${baseId}-prefix`}
                value={prefix}
                onChange={(event) => setPrefix(event.target.value)}
                placeholder={tDialog("prefixPlaceholder")}
                autoComplete="off"
                className="font-mono"
                aria-invalid={!!errors.prefix || undefined}
              />
              <FieldDescription>{tDialog("prefixHint")}</FieldDescription>
              <FieldError>{errors.prefix}</FieldError>
            </Field>

            <Field data-invalid={!!errors.url || undefined}>
              <FieldLabel htmlFor={`${baseId}-url`}>
                {tDialog("urlLabel")}
              </FieldLabel>
              <Input
                id={`${baseId}-url`}
                type="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://mcp.example.com/mcp"
                autoComplete="off"
                aria-invalid={!!errors.url || undefined}
              />
              <FieldDescription>{tDialog("urlHint")}</FieldDescription>
              <FieldError>{errors.url}</FieldError>
              {urlChanged && (
                <Alert variant="warning">
                  <AlertDescription>
                    {tDialog("urlChangeWarning")}
                  </AlertDescription>
                </Alert>
              )}
            </Field>

            <Field data-invalid={!!errors.token || undefined}>
              <FieldLabel htmlFor={`${baseId}-token`}>
                {tDialog("tokenLabel")}
              </FieldLabel>
              <Input
                id={`${baseId}-token`}
                type="password"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                autoComplete="new-password"
                aria-invalid={!!errors.token || undefined}
              />
              <FieldDescription>
                {existing
                  ? existing.maskedHint
                    ? tDialog("tokenKeepHint", { hint: existing.maskedHint })
                    : tDialog("tokenKeepHintNoValue")
                  : tDialog("tokenHint")}
              </FieldDescription>
              <FieldError>{errors.token}</FieldError>
            </Field>

            <Field data-invalid={!!errors.headerName || undefined}>
              <FieldLabel htmlFor={`${baseId}-header`}>
                {tDialog("headerLabel")}
              </FieldLabel>
              <Input
                id={`${baseId}-header`}
                value={headerName}
                onChange={(event) => setHeaderName(event.target.value)}
                placeholder="Authorization"
                autoComplete="off"
                className="font-mono"
                aria-invalid={!!errors.headerName || undefined}
              />
              <FieldDescription>{tDialog("headerHint")}</FieldDescription>
              <FieldError>{errors.headerName}</FieldError>
            </Field>

            <Field data-invalid={!!errors.agentAccess || undefined}>
              <FieldLabel htmlFor={`${baseId}-agent-access`}>
                {tDialog("agentAccess.label")}
              </FieldLabel>
              <Select
                value={agentAccess}
                onValueChange={(value) =>
                  setAgentAccess(value as AssistantAccess)
                }
                items={accessItems}
              >
                <SelectTrigger
                  id={`${baseId}-agent-access`}
                  className="w-full"
                  aria-invalid={!!errors.agentAccess || undefined}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {ACCESS_LEVELS.map((value) => (
                      <SelectItem key={value} value={value}>
                        {tDialog(`agentAccess.${value}`)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription>{tDialog("agentAccess.hint")}</FieldDescription>
              <FieldError>{errors.agentAccess}</FieldError>
            </Field>

            <Field orientation="horizontal">
              <Checkbox
                id={`${baseId}-tls`}
                checked={allowInsecureTls}
                onCheckedChange={(value) => setAllowInsecureTls(value === true)}
              />
              <FieldContent>
                <FieldLabel
                  htmlFor={`${baseId}-tls`}
                  className="cursor-pointer font-normal"
                >
                  {tDialog("allowInsecureTlsLabel")}
                </FieldLabel>
                <FieldDescription>
                  {tDialog("allowInsecureTlsHint")}
                </FieldDescription>
              </FieldContent>
            </Field>
          </FieldGroup>

          {errors.global && (
            <Alert variant="error">
              <AlertDescription>{errors.global}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <DialogClose render={<Button variant="outline" type="button" />}>
              {tDialog("cancelButton")}
            </DialogClose>
            <Button type="submit" disabled={submitting}>
              {submitting ? (
                <>
                  <Spinner data-icon="inline-start" aria-hidden />
                  {tDialog("savingLabel")}
                </>
              ) : (
                tDialog("saveButton")
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

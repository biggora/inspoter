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
  FieldLegend,
  FieldSet,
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
import type {
  AppIntegration,
  AssistantAccess,
} from "@/generated/prisma/client";
import {
  assistantAccessOptions,
  clampAssistantAccess,
} from "@/lib/agents/app-access";
import type { AppAuthKind } from "@/lib/dashboards/integrations/core/meta";
import { APP_META, INTEGRATION_APPS } from "@/lib/dashboards/integrations/meta";
import {
  ApiError,
  appConnectionsApi,
  type AppConnectionDto,
} from "./app-connections-api";

// Add / edit one app connection. On create the app decides which credential
// fields appear (API key, or username + password, or a lone password). On edit
// the app is fixed and an untouched secret field keeps the stored value: the
// form never receives a secret, only a masked hint.

interface AppConnectionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing: AppConnectionDto | null;
  /** Called with the saved connection, so the caller can test it. */
  onSaved: (connection: AppConnectionDto) => void;
}

const SECRET_FIELDS = ["apiKey", "password", "proxyPassword", "proxyToken"];

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * The field a 409 APP_SECRET_REQUIRED asks the user to enter again, or null
 * for any other error. A missing or unknown field falls back to the app's
 * main secret.
 */
export function secretReentryField(
  err: unknown,
  auth: AppAuthKind,
): string | null {
  if (
    !(err instanceof ApiError) ||
    err.status !== 409 ||
    err.code !== "APP_SECRET_REQUIRED"
  ) {
    return null;
  }
  if (err.field && SECRET_FIELDS.includes(err.field)) return err.field;
  return auth === "apiKey" ? "apiKey" : "password";
}

export function AppConnectionDialog({
  open,
  onOpenChange,
  existing,
  onSaved,
}: AppConnectionDialogProps) {
  const t = useTranslations("integrations.connections");
  const tDialog = useTranslations("integrations.connections.dialog");
  const baseId = useId();
  const [app, setApp] = useState<AppIntegration>(
    existing?.app ?? INTEGRATION_APPS[0],
  );
  const [label, setLabel] = useState(existing?.label ?? "");
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? "");
  const [publicUrl, setPublicUrl] = useState(existing?.publicUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [username, setUsername] = useState(existing?.username ?? "");
  const [password, setPassword] = useState("");
  const [proxyUsername, setProxyUsername] = useState(
    existing?.proxyUsername ?? "",
  );
  const [proxyPassword, setProxyPassword] = useState("");
  const [proxyToken, setProxyToken] = useState("");
  const [clearProxy, setClearProxy] = useState(false);
  const [allowInsecureTls, setAllowInsecureTls] = useState(
    existing?.allowInsecureTls ?? false,
  );
  const [agentAccess, setAgentAccess] = useState<AssistantAccess>(
    existing?.agentAccess ?? "NONE",
  );
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const meta = APP_META[app];
  const editing = existing !== null;
  const showApiKey = meta.auth === "apiKey";
  const showUsername = meta.auth === "usernamePassword";
  const showPassword = meta.auth !== "apiKey";
  const newOrigin = originOf(baseUrl);
  const originChanged =
    editing && newOrigin !== null && newOrigin !== originOf(existing.baseUrl);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setErrors({});
    try {
      let saved: AppConnectionDto;
      if (existing) {
        // Only what changed: an untouched secret stays as stored, and so does
        // an unchanged username.
        saved = await appConnectionsApi.update(existing.id, {
          label,
          baseUrl,
          publicUrl,
          allowInsecureTls,
          agentAccess,
          ...(apiKey ? { apiKey } : {}),
          ...(password ? { password } : {}),
          ...(clearProxy
            ? { proxyUsername: "", proxyPassword: "", proxyToken: "" }
            : {
                ...(proxyUsername !== (existing.proxyUsername ?? "")
                  ? { proxyUsername }
                  : {}),
                ...(proxyPassword ? { proxyPassword } : {}),
                ...(proxyToken ? { proxyToken } : {}),
              }),
          ...(showUsername && username !== (existing.username ?? "")
            ? { username }
            : {}),
        });
      } else {
        saved = await appConnectionsApi.create({
          app,
          label,
          baseUrl,
          ...(publicUrl ? { publicUrl } : {}),
          allowInsecureTls,
          agentAccess,
          ...(showApiKey && apiKey ? { apiKey } : {}),
          ...(showUsername && username ? { username } : {}),
          ...(showPassword && password ? { password } : {}),
          ...(proxyUsername ? { proxyUsername } : {}),
          ...(proxyPassword ? { proxyPassword } : {}),
          ...(proxyToken ? { proxyToken } : {}),
        });
      }
      toast.success(t("savedToast"));
      onOpenChange(false);
      onSaved(saved);
    } catch (err) {
      const reentry = secretReentryField(err, meta.auth);
      if (reentry) {
        setErrors({ [reentry]: tDialog("errors.APP_SECRET_REQUIRED") });
      } else if (
        err instanceof ApiError &&
        err.code === "APP_CONNECTION_CHANGED"
      ) {
        setErrors({ global: tDialog("errors.APP_CONNECTION_CHANGED") });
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
          global: err instanceof ApiError ? err.message : t("saveError"),
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  function secretHint(): string {
    if (!editing) return meta.authOptional ? tDialog("optionalHint") : "";
    return existing.maskedHint
      ? tDialog("secretKeepHint", { hint: existing.maskedHint })
      : tDialog("secretKeepHintNoValue");
  }

  const accessOptions = assistantAccessOptions(app);
  const accessItems = Object.fromEntries(
    accessOptions.map((value) => [value, tDialog(`agentAccess.${value}`)]),
  );

  function changeApp(value: AppIntegration) {
    setApp(value);
    setAgentAccess((current) => clampAssistantAccess(value, current));
  }

  const appItems = Object.fromEntries(
    INTEGRATION_APPS.map((value) => [value, APP_META[value].label]),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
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
            <Field data-disabled={editing || undefined}>
              <FieldLabel htmlFor={`${baseId}-app`}>
                {tDialog("appLabel")}
              </FieldLabel>
              <Select
                value={app}
                onValueChange={(value) => changeApp(value as AppIntegration)}
                items={appItems}
                disabled={editing}
              >
                <SelectTrigger id={`${baseId}-app`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {INTEGRATION_APPS.map((value) => (
                      <SelectItem key={value} value={value}>
                        {APP_META[value].label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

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

            <Field data-invalid={!!errors.baseUrl || undefined}>
              <FieldLabel htmlFor={`${baseId}-url`}>
                {tDialog("baseUrlLabel")}
              </FieldLabel>
              <Input
                id={`${baseId}-url`}
                type="url"
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder={meta.exampleUrl}
                autoComplete="off"
                aria-invalid={!!errors.baseUrl || undefined}
              />
              <FieldDescription>
                {tDialog("baseUrlHint", { example: meta.exampleUrl })}
              </FieldDescription>
              <FieldError>{errors.baseUrl}</FieldError>
              {originChanged && (
                <Alert variant="warning">
                  <AlertDescription>
                    {tDialog("originChangeWarning")}
                  </AlertDescription>
                </Alert>
              )}
            </Field>

            <Field data-invalid={!!errors.publicUrl || undefined}>
              <FieldLabel htmlFor={`${baseId}-public-url`}>
                {tDialog("publicUrlLabel")}
              </FieldLabel>
              <Input
                id={`${baseId}-public-url`}
                type="url"
                value={publicUrl}
                onChange={(event) => setPublicUrl(event.target.value)}
                autoComplete="off"
                aria-invalid={!!errors.publicUrl || undefined}
              />
              <FieldDescription>{tDialog("publicUrlHint")}</FieldDescription>
              <FieldError>{errors.publicUrl}</FieldError>
            </Field>

            {showApiKey && (
              <Field data-invalid={!!errors.apiKey || undefined}>
                <FieldLabel htmlFor={`${baseId}-key`}>
                  {tDialog("apiKeyLabel")}
                </FieldLabel>
                <Input
                  id={`${baseId}-key`}
                  type="password"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  autoComplete="off"
                  aria-invalid={!!errors.apiKey || undefined}
                />
                {secretHint() && (
                  <FieldDescription>{secretHint()}</FieldDescription>
                )}
                <FieldError>{errors.apiKey}</FieldError>
              </Field>
            )}

            {showUsername && (
              <Field data-invalid={!!errors.username || undefined}>
                <FieldLabel htmlFor={`${baseId}-user`}>
                  {tDialog("usernameLabel")}
                </FieldLabel>
                <Input
                  id={`${baseId}-user`}
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="off"
                  aria-invalid={!!errors.username || undefined}
                />
                <FieldError>{errors.username}</FieldError>
              </Field>
            )}

            {showPassword && (
              <Field data-invalid={!!errors.password || undefined}>
                <FieldLabel htmlFor={`${baseId}-pass`}>
                  {tDialog("passwordLabel")}
                </FieldLabel>
                <Input
                  id={`${baseId}-pass`}
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  aria-invalid={!!errors.password || undefined}
                />
                {secretHint() && (
                  <FieldDescription>{secretHint()}</FieldDescription>
                )}
                <FieldError>{errors.password}</FieldError>
              </Field>
            )}

            <FieldSet>
              <FieldLegend variant="label">
                {tDialog("proxyLegend")}
              </FieldLegend>
              <FieldDescription>{tDialog("proxyHint")}</FieldDescription>
              <Field data-invalid={!!errors.proxyUsername || undefined}>
                <FieldLabel htmlFor={`${baseId}-proxy-user`}>
                  {tDialog("proxyUsernameLabel")}
                </FieldLabel>
                <Input
                  id={`${baseId}-proxy-user`}
                  value={proxyUsername}
                  onChange={(event) => setProxyUsername(event.target.value)}
                  autoComplete="off"
                  aria-invalid={!!errors.proxyUsername || undefined}
                />
                <FieldError>{errors.proxyUsername}</FieldError>
              </Field>
              <Field data-invalid={!!errors.proxyPassword || undefined}>
                <FieldLabel htmlFor={`${baseId}-proxy-pass`}>
                  {tDialog("proxyPasswordLabel")}
                </FieldLabel>
                <Input
                  id={`${baseId}-proxy-pass`}
                  type="password"
                  value={proxyPassword}
                  onChange={(event) => setProxyPassword(event.target.value)}
                  autoComplete="off"
                  aria-invalid={!!errors.proxyPassword || undefined}
                />
                {existing?.proxyAuth === "basic" && (
                  <FieldDescription>
                    {tDialog("proxyKeepHint")}
                  </FieldDescription>
                )}
                <FieldError>{errors.proxyPassword}</FieldError>
              </Field>
              <Field data-invalid={!!errors.proxyToken || undefined}>
                <FieldLabel htmlFor={`${baseId}-proxy-token`}>
                  {tDialog("proxyTokenLabel")}
                </FieldLabel>
                <Input
                  id={`${baseId}-proxy-token`}
                  type="password"
                  value={proxyToken}
                  onChange={(event) => setProxyToken(event.target.value)}
                  autoComplete="off"
                  aria-invalid={!!errors.proxyToken || undefined}
                />
                <FieldDescription>
                  {existing?.proxyAuth === "bearer"
                    ? tDialog("proxyKeepHint")
                    : tDialog("proxyTokenHint")}
                </FieldDescription>
                <FieldError>{errors.proxyToken}</FieldError>
              </Field>
              {existing?.proxyAuth && (
                <Field orientation="horizontal">
                  <Checkbox
                    id={`${baseId}-proxy-clear`}
                    checked={clearProxy}
                    onCheckedChange={(value) => setClearProxy(value === true)}
                  />
                  <FieldLabel
                    htmlFor={`${baseId}-proxy-clear`}
                    className="cursor-pointer font-normal"
                  >
                    {tDialog("proxyClearLabel")}
                  </FieldLabel>
                </Field>
              )}
            </FieldSet>

            {accessOptions.length > 1 ? (
              <Field data-invalid={!!errors.agentAccess || undefined}>
                <FieldLabel htmlFor={`${baseId}-agent-access`}>
                  {tDialog("agentAccess.label")}
                </FieldLabel>
                <Select
                  value={agentAccess}
                  onValueChange={(value, details) => {
                    // Base UI 1.9 resets a value that drops out of the item
                    // list to the initial one (reason "none"); changeApp has
                    // already clamped it to the nearest allowed level.
                    if (details.reason === "none") return;
                    setAgentAccess(value as AssistantAccess);
                  }}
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
                      {accessOptions.map((value) => (
                        <SelectItem key={value} value={value}>
                          {tDialog(`agentAccess.${value}`)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>
                  {tDialog("agentAccess.hint")}
                </FieldDescription>
                <FieldError>{errors.agentAccess}</FieldError>
                {app === "SEERR" && agentAccess === "WRITE" && (
                  <Alert variant="warning">
                    <AlertDescription>
                      {tDialog("agentAccess.seerrWriteWarning")}
                    </AlertDescription>
                  </Alert>
                )}
              </Field>
            ) : (
              <p className="text-muted-foreground text-sm">
                {tDialog("agentAccess.noTools")}
              </p>
            )}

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

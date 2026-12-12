"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Label } from "@/components/ui/label";
import { LoadingRegion } from "@/components/ui/loading";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  ApiError,
  isMcpMessageCode,
  mcpServersApi,
  type McpServerDetailDto,
  type McpServerDto,
  type McpToolAccess,
  type McpToolDto,
  type McpToolSelection,
} from "./mcp-servers-api";

// The allowlist of one external MCP server: which of the tools it offers the
// assistant may call, and at what access level.
//
// Security rule of this dialog: PUT /tools is a full replace, so what is sent
// is what is approved. A tool whose definition changed on the server (state
// CHANGED) is off until the operator switches it on here, and a CHANGED or
// missing entry the operator did not touch is never sent — otherwise saving
// would silently re-approve it.

type Choice = "OFF" | McpToolAccess;

const ACCESS_LEVELS: McpToolAccess[] = ["READ", "WRITE"];

/** What a model-facing tool gets when the operator first switches it on. */
function suggestedAccess(tool: McpToolDto): McpToolAccess {
  return tool.readOnlyHint === true ? "READ" : "WRITE";
}

/** What the row shows: the operator's choice this session, else what is saved. */
function effectiveChoice(
  tool: McpToolDto,
  edits: ReadonlyMap<string, Choice>,
): Choice {
  const edit = edits.get(tool.name);
  if (edit) return edit;
  return tool.enabled?.state === "ACTIVE" ? tool.enabled.access : "OFF";
}

/**
 * The full list for PUT. Only ACTIVE tools the operator left on and tools the
 * operator switched on this session, each with the hash of the catalog they
 * can see now.
 */
export function buildToolSelections(
  tools: readonly McpToolDto[],
  edits: ReadonlyMap<string, Choice>,
): McpToolSelection[] {
  return tools.flatMap((tool) => {
    if (!tool.enableable) return [];
    const choice = effectiveChoice(tool, edits);
    if (choice === "OFF") return [];
    return [{ name: tool.name, access: choice, schemaHash: tool.schemaHash }];
  });
}

interface McpServerToolsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  server: Pick<McpServerDto, "id" | "label">;
  /** The catalog or the allowlist changed; the caller reloads its list. */
  onChanged: () => void;
}

export function McpServerToolsDialog({
  open,
  onOpenChange,
  server,
  onChanged,
}: McpServerToolsDialogProps) {
  const t = useTranslations("integrations.mcp");
  const tTools = useTranslations("integrations.mcp.tools");
  const [detail, setDetail] = useState<McpServerDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Map<string, Choice>>(new Map());
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{
    variant: "error" | "warning";
    text: string;
  } | null>(null);

  const load = useCallback(() => {
    return mcpServersApi
      .get(server.id)
      .then((data) => {
        setDetail(data);
        setLoadError(null);
      })
      .catch(() => setLoadError(tTools("loadError")))
      .finally(() => setLoading(false));
  }, [server.id, tTools]);

  useEffect(() => {
    void load();
  }, [load]);

  function setChoice(name: string, choice: Choice) {
    setEdits((prev) => new Map(prev).set(name, choice));
  }

  function toggle(tool: McpToolDto, checked: boolean) {
    setChoice(tool.name, checked ? suggestedAccess(tool) : "OFF");
  }

  async function handleRefresh() {
    setRefreshing(true);
    setNotice(null);
    try {
      const result = await mcpServersApi.refresh(server.id);
      if (result.ok) {
        // A new catalog can carry new hashes; what was picked against the old
        // one must be reviewed again rather than carried over.
        setDetail(result.server);
        setEdits(new Map());
        setRemoved(new Set());
        onChanged();
        toast.success(
          tTools("refreshedToast", { count: result.server.toolCount }),
        );
      } else {
        setNotice({
          variant: "error",
          text: t("checkFailedToast", {
            label: server.label,
            reason: t(`errors.${result.code}`),
          }),
        });
      }
    } catch (err) {
      setNotice({
        variant: "error",
        text:
          err instanceof ApiError && isMcpMessageCode(err.code)
            ? t(`errors.${err.code}`)
            : t("checkError"),
      });
    } finally {
      setRefreshing(false);
    }
  }

  async function handleSave() {
    if (!detail) return;
    setSaving(true);
    setNotice(null);
    try {
      const saved = await mcpServersApi.setTools(
        server.id,
        buildToolSelections(detail.tools, edits),
      );
      setDetail(saved);
      setEdits(new Map());
      setRemoved(new Set());
      onChanged();
      toast.success(tTools("savedToast"));
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === "MCP_TOOL_CHANGED" || err.code === "MCP_TOOL_UNKNOWN")
      ) {
        // The catalog moved under the operator: show the current one and make
        // them choose again.
        setEdits(new Map());
        setRemoved(new Set());
        await load();
        onChanged();
        setNotice({ variant: "warning", text: tTools("changedWhileEditing") });
      } else {
        setNotice({
          variant: "error",
          text:
            err instanceof ApiError && isMcpMessageCode(err.code)
              ? t(`errors.${err.code}`)
              : tTools("saveError"),
        });
      }
    } finally {
      setSaving(false);
    }
  }

  const missing = (detail?.missingTools ?? []).filter(
    (tool) => !removed.has(tool.name),
  );
  const dirty = edits.size > 0 || removed.size > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{tTools("title", { label: server.label })}</DialogTitle>
          <DialogDescription>{tTools("description")}</DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-2">
          <p className="text-muted-foreground text-xs">
            {detail?.toolsRefreshedAt
              ? tTools("refreshedAt", {
                  at: new Date(detail.toolsRefreshedAt),
                })
              : tTools("neverRefreshed")}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing || saving}
            onClick={handleRefresh}
          >
            {refreshing ? (
              <>
                <Spinner data-icon="inline-start" aria-hidden />
                {tTools("refreshingLabel")}
              </>
            ) : (
              <>
                <Icon
                  name="ri-refresh-line"
                  aria-hidden
                  data-icon="inline-start"
                />
                {tTools("refreshButton")}
              </>
            )}
          </Button>
        </div>

        <div aria-live="polite" className="contents">
          {notice && (
            <Alert variant={notice.variant}>
              <AlertDescription>{notice.text}</AlertDescription>
            </Alert>
          )}
        </div>

        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {loading ? (
            <LoadingRegion>
              <Skeleton className="h-32 w-full" />
            </LoadingRegion>
          ) : loadError ? (
            <Alert variant="error">
              <AlertDescription>{loadError}</AlertDescription>
            </Alert>
          ) : detail && detail.tools.length === 0 && missing.length === 0 ? (
            <p className="text-muted-foreground py-6 text-sm">
              {tTools("empty")}
            </p>
          ) : detail ? (
            <div className="flex flex-col gap-4">
              <ul className="flex flex-col gap-2">
                {detail.tools.map((tool) => (
                  <ToolRow
                    key={tool.name}
                    tool={tool}
                    choice={effectiveChoice(tool, edits)}
                    disabled={saving}
                    onToggle={(checked) => toggle(tool, checked)}
                    onAccess={(access) => setChoice(tool.name, access)}
                  />
                ))}
              </ul>

              {missing.length > 0 && (
                <section className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">
                    {tTools("missingTitle")}
                  </h3>
                  <p className="text-muted-foreground text-xs">
                    {tTools("missingHint")}
                  </p>
                  <ul className="flex flex-col gap-2">
                    {missing.map((tool) => (
                      <li
                        key={tool.name}
                        className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
                      >
                        <span className="min-w-0 font-mono text-sm break-all">
                          {tool.name}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={saving}
                          aria-label={tTools("removeAria", {
                            name: tool.name,
                          })}
                          onClick={() =>
                            setRemoved((prev) => new Set(prev).add(tool.name))
                          }
                        >
                          {tTools("removeButton")}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" type="button" />}>
            {tTools("closeButton")}
          </DialogClose>
          <Button
            type="button"
            disabled={!dirty || saving || refreshing || !detail}
            onClick={handleSave}
          >
            {saving ? (
              <>
                <Spinner data-icon="inline-start" aria-hidden />
                {tTools("savingLabel")}
              </>
            ) : (
              tTools("saveButton")
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ToolRowProps {
  tool: McpToolDto;
  choice: Choice;
  disabled: boolean;
  onToggle: (checked: boolean) => void;
  onAccess: (access: McpToolAccess) => void;
}

function ToolRow({ tool, choice, disabled, onToggle, onAccess }: ToolRowProps) {
  const t = useTranslations("integrations.mcp.tools");
  const checkboxId = useId();
  const changed = tool.enabled?.state === "CHANGED";
  const accessItems = {
    READ: t("accessREAD"),
    WRITE: t("accessWRITE"),
  };

  return (
    <li className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 font-mono text-sm font-medium break-all">
            {tool.exposedName}
          </span>
          {tool.destructiveHint === true && (
            <Badge variant="destructive">{t("destructiveBadge")}</Badge>
          )}
          {tool.readOnlyHint === true && (
            <Badge variant="outline">{t("readOnlyBadge")}</Badge>
          )}
        </div>
        <p className="text-muted-foreground text-xs break-all">
          {t("originalName", { name: tool.name })}
        </p>
        {tool.description && (
          <div className="flex flex-col gap-0.5">
            <p className="text-muted-foreground text-xs font-medium">
              {t("serverTextLabel")}
            </p>
            {/* Plain text only: the description comes from the remote server. */}
            <p className="text-sm break-words whitespace-pre-wrap">
              {tool.description}
            </p>
          </div>
        )}
        {changed && (
          <Badge variant="warning" className="h-auto whitespace-normal">
            {t("changedBadge")}
          </Badge>
        )}
        {!tool.enableable && (
          <p className="text-muted-foreground text-xs">
            {tool.reason === "SCHEMA_TOO_LARGE"
              ? t("reasonSchemaTooLarge")
              : tool.reason === "INVALID_NAME"
                ? t("reasonInvalidName")
                : tool.reason === "INVALID_SCHEMA"
                  ? t("reasonInvalidSchema")
                  : tool.reason === "NAME_CONFLICT"
                    ? t("reasonNameConflict")
                    : t("reasonUnknown")}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <div className="flex items-center gap-2">
          <Checkbox
            id={checkboxId}
            checked={choice !== "OFF"}
            disabled={disabled || !tool.enableable}
            onCheckedChange={(checked) => onToggle(checked === true)}
          />
          <Label
            htmlFor={checkboxId}
            className="cursor-pointer text-sm font-normal"
          >
            <span aria-hidden>{t("enableLabel")}</span>
            <span className="sr-only">
              {t("enableAria", { name: tool.exposedName })}
            </span>
          </Label>
        </div>
        <Select
          value={choice === "OFF" ? null : choice}
          onValueChange={(value) => onAccess(value as McpToolAccess)}
          items={accessItems}
          disabled={disabled || !tool.enableable || choice === "OFF"}
        >
          <SelectTrigger
            className="w-32"
            aria-label={t("accessAria", { name: tool.exposedName })}
          >
            <SelectValue placeholder={t("accessPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {ACCESS_LEVELS.map((value) => (
                <SelectItem key={value} value={value}>
                  {accessItems[value]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
    </li>
  );
}

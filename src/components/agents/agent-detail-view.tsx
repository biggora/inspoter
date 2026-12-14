"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";

import { Link, useRouter } from "@/i18n/navigation";
import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import type { AgentScope } from "@/lib/agents/scopes";
import type { AgentDetail } from "@/lib/services/agents";
import type { AgentScheduleSummary } from "@/lib/services/agent-schedules";
import type { SkillSummary } from "@/lib/services/skills";
import { agentsApi, ApiError } from "./api";
import { AgentDialog, type AgentDialogState } from "./agent-dialog";
import {
  AgentAppsField,
  type AgentAppConnectionOption,
} from "./agent-apps-field";
import {
  AgentMcpServersField,
  type AgentMcpServerOption,
} from "./agent-mcp-servers-field";
import { AgentScopesField } from "./agent-scopes-field";
import { AgentSchedulesCard } from "./agent-schedules-card";
import { RunDialog } from "./run-dialog";
import {
  TOKEN_EDIT_UNREVIEWED,
  tokenEditAt,
  useTokenEditGuard,
} from "./token-edit-guard";

// Read scopes whose content other people or systems write: mail and chat
// messages, webhook-ingested alerts, and logs.
const OUTSIDER_TEXT_SCOPES: readonly AgentScope[] = [
  "mail:read",
  "messages:read",
  "alerts:read",
  "logs:read",
];

interface AgentDetailViewProps {
  agent: AgentDetail;
  skills: SkillSummary[];
  schedules: AgentScheduleSummary[];
  appConnections: AgentAppConnectionOption[];
  mcpServers?: AgentMcpServerOption[];
}

export function AgentDetailView({
  agent,
  skills,
  schedules,
  appConnections,
  mcpServers = [],
}: AgentDetailViewProps) {
  const t = useTranslations("agents");
  const format = useFormatter();
  const router = useRouter();
  const { guard, dialog: tokenEditDialog } = useTokenEditGuard(
    agent.tokenPromptEdit,
  );
  const [reviewing, setReviewing] = useState(false);
  const [dialogState, setDialogState] = useState<AgentDialogState | null>(null);
  const [runOpen, setRunOpen] = useState(false);

  const [scopes, setScopes] = useState<AgentScope[]>(agent.scopes);
  const [appConnectionIds, setAppConnectionIds] = useState<string[]>(
    agent.appConnectionIds,
  );
  const [mcpServerIds, setMcpServerIds] = useState<string[]>(
    agent.mcpServerIds,
  );
  const [savingScopes, setSavingScopes] = useState(false);

  const [attached, setAttached] = useState<string[]>(
    agent.skills.map((skill) => skill.id),
  );
  const [savingSkills, setSavingSkills] = useState(false);

  // Plan 7.3: text written by outsiders plus an outward write path is the
  // prompt-injection shape. Warn only; the operator may want both.
  const readsOutsiderText = scopes.some((scope) =>
    OUTSIDER_TEXT_SCOPES.includes(scope),
  );
  const canWriteExternally =
    scopes.includes("apps:write") &&
    (appConnections.some(
      (item) =>
        appConnectionIds.includes(item.id) && item.agentAccess === "WRITE",
    ) ||
      mcpServers.some(
        (item) =>
          mcpServerIds.includes(item.id) && item.agentAccess === "WRITE",
      ));

  const skillsById = new Map(skills.map((skill) => [skill.id, skill]));
  const available = skills.filter((skill) => !attached.includes(skill.id));

  async function saveScopes() {
    setSavingScopes(true);
    try {
      // The connection ids are sent even when apps:read is unticked: the
      // resolver ignores them without the scope, and keeping them spares the
      // operator re-picking after a re-tick.
      const saved = await guard((ack) =>
        agentsApi.update(agent.id, {
          scopes,
          appConnectionIds,
          mcpServerIds,
          ...ack,
        }),
      );
      if (saved.status === "stopped") return;
      toast.success(t("accessSavedToast"));
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t("saveAgentError"));
    } finally {
      setSavingScopes(false);
    }
  }

  // "Mark reviewed" names the edit the screen shows. If the token wrote again
  // in the meantime the server answers 409 and the page reloads with the new
  // date instead.
  const pendingEdit = agent.tokenPromptEdit?.pending
    ? agent.tokenPromptEdit
    : null;

  function formatEditDate(at: Date | string): string {
    return format.dateTime(new Date(at), {
      dateStyle: "medium",
      timeStyle: "short",
    });
  }

  async function markReviewed() {
    if (!pendingEdit) return;
    setReviewing(true);
    try {
      await agentsApi.reviewTokenEdit(agent.id, tokenEditAt(pendingEdit.at));
      toast.success(t("tokenEditReviewedToast"));
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === TOKEN_EDIT_UNREVIEWED) {
        toast.error(t("tokenEditChangedReload"));
        router.refresh();
      } else {
        toast.error(
          err instanceof ApiError ? err.message : t("saveAgentError"),
        );
      }
    } finally {
      setReviewing(false);
    }
  }

  async function saveSkills() {
    setSavingSkills(true);
    try {
      await agentsApi.setSkills(agent.id, attached);
      toast.success(t("skillsSavedToast"));
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t("saveAgentError"));
    } finally {
      setSavingSkills(false);
    }
  }

  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= attached.length) return;
    const next = [...attached];
    [next[index], next[target]] = [next[target], next[index]];
    setAttached(next);
  }

  return (
    <>
      <PageHeader
        back={{ href: "/agents/agents", label: t("backToAgents") }}
        title={agent.name}
        description={agent.description ?? undefined}
        actions={
          <>
            <Button
              render={<Link href={`/agents?agentId=${agent.id}`} />}
              nativeButton={false}
              variant="outline"
              disabled={!agent.isActive}
            >
              <Icon
                name="ri-message-2-line"
                aria-hidden
                data-icon="inline-start"
              />
              {t("startChatButton")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialogState({ mode: "edit", agent })}
            >
              <Icon name="ri-edit-line" aria-hidden data-icon="inline-start" />
              {t("editAction")}
            </Button>
            <Button
              type="button"
              disabled={!agent.isActive}
              onClick={() => setRunOpen(true)}
            >
              <Icon name="ri-play-line" aria-hidden data-icon="inline-start" />
              {t("runNowButton")}
            </Button>
          </>
        }
      />
      <PageBody>
        <div className="flex flex-col gap-6">
          {pendingEdit ? (
            <Alert
              variant="warning"
              role="status"
              aria-label={t("tokenEditBannerLabel")}
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <AlertDescription className="flex items-center gap-2">
                <Icon name="ri-alert-line" aria-hidden />
                <span>
                  {pendingEdit.tokenName
                    ? t("tokenEditBanner", {
                        name: pendingEdit.tokenName,
                        date: formatEditDate(pendingEdit.at),
                      })
                    : t("tokenEditBannerUnknownToken", {
                        date: formatEditDate(pendingEdit.at),
                      })}
                </span>
              </AlertDescription>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={reviewing}
                onClick={markReviewed}
              >
                {t("markTokenEditReviewed")}
              </Button>
            </Alert>
          ) : null}

          <AgentSchedulesCard
            agentId={agent.id}
            schedules={schedules}
            tokenPromptEdit={agent.tokenPromptEdit}
          />

          <Card>
            <CardHeader>
              <CardTitle>
                <h2>{t("accessTitle")}</h2>
              </CardTitle>
              <CardDescription>{t("accessDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <p className="text-muted-foreground text-sm">
                {t("accessTokenNote")}
              </p>
              <AgentScopesField
                value={scopes}
                onChange={setScopes}
                disabled={savingScopes}
              />
              {scopes.includes("apps:read") && (
                <AgentAppsField
                  connections={appConnections}
                  value={appConnectionIds}
                  onChange={setAppConnectionIds}
                  disabled={savingScopes}
                />
              )}
              {scopes.includes("apps:read") && (
                <AgentMcpServersField
                  servers={mcpServers}
                  value={mcpServerIds}
                  onChange={setMcpServerIds}
                  disabled={savingScopes}
                />
              )}
              {readsOutsiderText && canWriteExternally ? (
                <Alert variant="warning">
                  <AlertDescription>{t("injectionWarning")}</AlertDescription>
                </Alert>
              ) : null}
              <div>
                <Button
                  type="button"
                  onClick={saveScopes}
                  disabled={savingScopes}
                >
                  {savingScopes ? t("savingButton") : t("saveAccessButton")}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                <h2>{t("skillsTitle")}</h2>
              </CardTitle>
              <CardDescription>{t("skillsDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="grid gap-6 md:grid-cols-2">
                <section className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">
                    {t("attachedSkillsLabel")}
                  </h3>
                  {attached.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                      {t("noSkillsAttached")}
                    </p>
                  ) : (
                    <ol className="flex flex-col gap-2">
                      {attached.map((skillId, index) => (
                        <li
                          key={skillId}
                          className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
                        >
                          <span className="text-sm">
                            {skillsById.get(skillId)?.name ?? skillId}
                          </span>
                          <span className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={t("moveUpAction")}
                              disabled={index === 0}
                              onClick={() => move(index, -1)}
                            >
                              <Icon name="ri-arrow-up-line" aria-hidden />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={t("moveDownAction")}
                              disabled={index === attached.length - 1}
                              onClick={() => move(index, 1)}
                            >
                              <Icon name="ri-arrow-down-line" aria-hidden />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setAttached(
                                  attached.filter((id) => id !== skillId),
                                )
                              }
                            >
                              {t("detachSkillAction")}
                            </Button>
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>

                <section className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">
                    {t("availableSkillsLabel")}
                  </h3>
                  {available.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                      {t("noSkillsAvailable")}
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {available.map((skill) => (
                        <li
                          key={skill.id}
                          className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
                        >
                          <span className="text-sm">
                            {skill.name}
                            <span className="text-muted-foreground block text-xs">
                              {skill.description}
                            </span>
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setAttached([...attached, skill.id])}
                          >
                            {t("attachSkillAction")}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
              <div>
                <Button
                  type="button"
                  onClick={saveSkills}
                  disabled={savingSkills}
                >
                  {savingSkills ? t("savingButton") : t("saveSkillsButton")}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </PageBody>

      {tokenEditDialog}

      <AgentDialog
        state={dialogState}
        onOpenChange={(open) => {
          if (!open) setDialogState(null);
        }}
        onSaved={() => {
          setDialogState(null);
          router.refresh();
        }}
      />

      <RunDialog
        agentId={agent.id}
        agentName={agent.name}
        open={runOpen}
        onOpenChange={setRunOpen}
      />
    </>
  );
}

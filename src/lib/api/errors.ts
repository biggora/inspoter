import { NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import {
  WorkspaceAccessDeniedError,
  WorkspaceContextRequiredError,
} from "@/lib/auth/dal";
import {
  AlertCategoryNotFoundError,
  AlertNotFoundError,
} from "@/lib/services/alerts";
import { CategoryHierarchyValidationError } from "@/lib/services/bookmarks";
import {
  DashboardLayoutValidationError,
  DashboardNotFoundError,
  DashboardWidgetConfigError,
  DashboardWidgetNotFoundError,
} from "@/lib/services/dashboards";
import {
  KanbanLimitReachedError,
  KanbanNotFoundError,
  KanbanValidationError,
} from "@/lib/services/kanban";
import {
  KanbanLabelLimitReachedError,
  KanbanLabelNameConflictError,
  KanbanLabelNotFoundError,
} from "@/lib/services/kanban-labels";
import {
  AgentLimitReachedError,
  AgentNameConflictError,
  AgentNotFoundError,
  AgentTokenEditUnreviewedError,
  AppConnectionNotInWorkspaceError,
  McpServerNotInWorkspaceError,
  SkillNotInWorkspaceError,
} from "@/lib/services/agents";
import {
  McpCredentialsUnavailableError,
  McpPrefixConflictError,
  McpServerNotFoundError,
  McpTokenIsInspoterTokenError,
  McpTokenRequiredError,
  McpToolChangedError,
  McpToolUnknownError,
} from "@/lib/services/mcp-servers";
import {
  AgentInactiveError,
  AgentRunNotCancellableError,
  AgentRunNotFoundError,
} from "@/lib/services/agent-runs";
import { AgentScheduleNotFoundError } from "@/lib/services/agent-schedules";
import {
  SkillLimitReachedError,
  SkillNameConflictError,
  SkillNotFoundError,
  SkillToolUnknownError,
} from "@/lib/services/skills";
import {
  NoteLimitReachedError,
  NoteNotFoundError,
  NoteTitleConflictError,
  NoteVersionConflictError,
} from "@/lib/services/notes";
import {
  NoteFolderLimitReachedError,
  NoteFolderNameConflictError,
  NoteFolderNotFoundError,
  NoteHierarchyValidationError,
} from "@/lib/services/note-folders";
import {
  EncryptionNotConfiguredError,
  OutgoingWebhookNotFoundError,
  WebhookDeliveryNotFoundError,
} from "@/lib/services/outgoingWebhooks";
import {
  WorkspaceMemberRequiredError,
  WorkspaceOwnerRequiredError,
} from "@/lib/services/workspace-auth";
import { ServerMetricsError } from "@/lib/services/serverMetrics";
import { CredentialDeleteConflictError } from "@/lib/services/credentials";
import {
  AppConnectionChangedError,
  AppConnectionSecretReentryError,
} from "@/lib/services/app-connections";
import {
  WebhookTokenActiveError,
  WebhookTokenNotFoundError,
  WebhookTokenRevokedError,
} from "@/lib/services/webhookTokens";
import { jsonResponse } from "@/lib/api/response";
import { VALIDATION_MESSAGES } from "@/lib/validation/error-map";
import { logError } from "@/lib/services/logs";
import { MessageNameConflictError } from "@/lib/services/messages";
import {
  AgentConversationConflictError,
  AgentConversationNotFoundError,
  AgentConversationScopeDowngradeError,
  AgentConversationUnavailableError,
} from "@/lib/services/agent-conversations";
import { EmbeddingProfileConfigurationError } from "@/lib/services/note-index";
import { ManagementError } from "@/lib/services/management";
import { ExecutiveBriefError } from "@/lib/services/executive-briefs";

// Shared Prisma-error -> HTTP response mapping (code-review fix, Slice 1,
// minor #4). Without this, a nonexistent categoryId on bookmark create
// (FK violation, P2003) or an update/delete against a missing id (P2025)
// surfaced as an unhandled 500 from all four Bookmarks route handlers.
// Machine-readable `{error}` shape mirrors the validation-error responses
// (architecture §3.7 style). Anything else is rethrown so it still
// surfaces as a 500 (unexpected — not swallowed).
//
// Persistence to the Logs page (feat/logs unexpected-errors): only the
// genuinely unexpected paths are logged — the final `throw error` and the
// ServerMetricsError fallthrough to 500. The typed 400/403/404/409/503
// branches above are expected client-side rejections (bad input, not
// found, missing or foreign workspace context, ownership) and are
// deliberately left silent so the Logs page isn't flooded with noise no
// operator can act on. Logging is best-effort and only fires when a
// workspaceId is known.

// Truncate so a single pathological stack trace can't bloat the LogEntry
// table; enough context survives to identify the failing frame.
const STACK_TRUNCATE_LENGTH = 1000;

function logUnexpectedError(workspaceId: string | undefined, error: unknown) {
  if (!workspaceId) return;
  const name =
    error instanceof Error
      ? error.name
      : (error?.constructor?.name ?? typeof error);
  const message = error instanceof Error ? error.message : String(error);
  const details: Record<string, unknown> = { name };
  if (error instanceof Error && error.stack) {
    details.stack = error.stack.slice(0, STACK_TRUNCATE_LENGTH);
  }
  logError(workspaceId, "api", message, JSON.stringify(details));
}

export function toErrorResponse(
  error: unknown,
  workspaceId?: string,
): NextResponse {
  if (error instanceof WorkspaceContextRequiredError) {
    return jsonResponse(
      { error: "WORKSPACE_CONTEXT_REQUIRED", message: error.message },
      { status: 400 },
    );
  }
  // 403, identical for an unknown id and a non-member (no workspace probing).
  if (error instanceof WorkspaceAccessDeniedError) {
    return jsonResponse(
      { error: "WORKSPACE_ACCESS_DENIED", message: error.message },
      { status: 403 },
    );
  }
  if (error instanceof ManagementError) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: error.status },
    );
  }
  if (error instanceof ExecutiveBriefError) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: error.status },
    );
  }
  if (error instanceof MessageNameConflictError) {
    return jsonResponse({ error: error.code }, { status: 409 });
  }
  if (error instanceof CategoryHierarchyValidationError) {
    return jsonResponse({ error: error.message }, { status: 400 });
  }
  if (
    error instanceof AlertNotFoundError ||
    error instanceof AlertCategoryNotFoundError
  ) {
    return jsonResponse({ error: error.code }, { status: 404 });
  }
  if (
    error instanceof DashboardNotFoundError ||
    error instanceof DashboardWidgetNotFoundError
  ) {
    return jsonResponse({ error: error.code }, { status: 404 });
  }
  if (
    error instanceof DashboardLayoutValidationError ||
    error instanceof DashboardWidgetConfigError
  ) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: 400 },
    );
  }
  if (
    error instanceof KanbanNotFoundError ||
    error instanceof KanbanLabelNotFoundError
  ) {
    return jsonResponse({ error: error.code }, { status: 404 });
  }
  if (error instanceof KanbanValidationError) {
    return jsonResponse({ error: error.message }, { status: 400 });
  }
  if (
    error instanceof KanbanLimitReachedError ||
    error instanceof KanbanLabelLimitReachedError
  ) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: 409 },
    );
  }
  if (error instanceof KanbanLabelNameConflictError) {
    return jsonResponse({ error: error.code }, { status: 409 });
  }
  if (
    error instanceof NoteNotFoundError ||
    error instanceof NoteFolderNotFoundError
  ) {
    return jsonResponse({ error: error.code }, { status: 404 });
  }
  if (error instanceof NoteHierarchyValidationError) {
    return jsonResponse({ error: error.message }, { status: 400 });
  }
  if (error instanceof NoteFolderNameConflictError) {
    return jsonResponse({ error: error.code }, { status: 409 });
  }
  if (
    error instanceof NoteLimitReachedError ||
    error instanceof NoteFolderLimitReachedError
  ) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: 409 },
    );
  }
  if (error instanceof NoteTitleConflictError) {
    return jsonResponse(
      { error: error.code, suggestedTitle: error.suggestedTitle },
      { status: 409 },
    );
  }
  if (error instanceof NoteVersionConflictError) {
    return jsonResponse(
      { error: error.code, currentVersion: error.currentVersion },
      { status: 409 },
    );
  }
  if (
    error instanceof AgentNotFoundError ||
    error instanceof AgentRunNotFoundError ||
    error instanceof AgentScheduleNotFoundError ||
    error instanceof SkillNotFoundError ||
    error instanceof SkillNotInWorkspaceError
  ) {
    return jsonResponse({ error: error.code }, { status: 404 });
  }
  if (error instanceof AgentConversationNotFoundError) {
    return jsonResponse({ error: error.code }, { status: 404 });
  }
  if (error instanceof AgentConversationScopeDowngradeError) {
    return jsonResponse(
      { error: error.code, missingScopes: error.missingScopes },
      { status: 409 },
    );
  }
  if (
    error instanceof AgentConversationConflictError ||
    error instanceof AgentConversationUnavailableError
  ) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: 409 },
    );
  }
  if (error instanceof EmbeddingProfileConfigurationError) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: 400 },
    );
  }
  if (
    error instanceof AgentInactiveError ||
    error instanceof AgentRunNotCancellableError
  ) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: 409 },
    );
  }
  // The operator's write met an unreviewed token edit it did not acknowledge,
  // or one that is not the edit it saw. The interface decides between asking
  // and reloading; nothing was written.
  if (error instanceof AgentTokenEditUnreviewedError) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: 409 },
    );
  }
  if (
    error instanceof AgentNameConflictError ||
    error instanceof SkillNameConflictError
  ) {
    return jsonResponse({ error: error.code }, { status: 409 });
  }
  if (
    error instanceof AgentLimitReachedError ||
    error instanceof SkillLimitReachedError
  ) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: 409 },
    );
  }
  // One answer for an unknown and a foreign connection id, so the response
  // cannot be used to probe another workspace.
  if (error instanceof AppConnectionNotInWorkspaceError) {
    return jsonResponse(
      {
        error: [
          {
            path: ["appConnectionIds"],
            message: VALIDATION_MESSAGES.agent.appConnectionNotFound,
          },
        ],
      },
      { status: 400 },
    );
  }
  if (error instanceof McpServerNotInWorkspaceError) {
    return jsonResponse(
      {
        error: [
          {
            path: ["mcpServerIds"],
            message: VALIDATION_MESSAGES.agent.mcpServerNotFound,
          },
        ],
      },
      { status: 400 },
    );
  }
  if (error instanceof McpServerNotFoundError) {
    return jsonResponse({ error: error.code }, { status: 404 });
  }
  if (error instanceof McpTokenIsInspoterTokenError) {
    return jsonResponse({ error: error.code }, { status: 400 });
  }
  if (
    error instanceof McpPrefixConflictError ||
    error instanceof McpTokenRequiredError ||
    error instanceof McpCredentialsUnavailableError
  ) {
    return jsonResponse({ error: error.code }, { status: 409 });
  }
  // 409: the tool exists but is not what the operator approved; 400: it is not
  // offered at all. Both name the tools so the form can point at them.
  if (error instanceof McpToolChangedError) {
    return jsonResponse(
      { error: error.code, changedTools: error.changedTools },
      { status: 409 },
    );
  }
  if (error instanceof McpToolUnknownError) {
    return jsonResponse(
      { error: error.code, unknownTools: error.unknownTools },
      { status: 400 },
    );
  }
  // 400, not 404: the skill is fine, the tool list it was given is not — and
  // naming the offending tools is what lets the operator fix the form.
  if (error instanceof SkillToolUnknownError) {
    return jsonResponse(
      { error: error.code, unknownTools: error.unknownTools },
      { status: 400 },
    );
  }
  if (error instanceof WorkspaceOwnerRequiredError) {
    return jsonResponse(
      { error: "WORKSPACE_OWNER_REQUIRED", message: error.message },
      { status: 403 },
    );
  }
  if (error instanceof WorkspaceMemberRequiredError) {
    return jsonResponse(
      { error: "WORKSPACE_MEMBER_REQUIRED", message: error.message },
      { status: 403 },
    );
  }
  if (
    error instanceof OutgoingWebhookNotFoundError ||
    error instanceof WebhookDeliveryNotFoundError
  ) {
    return jsonResponse({ error: error.code }, { status: 404 });
  }
  if (error instanceof EncryptionNotConfiguredError) {
    return jsonResponse({ error: error.code }, { status: 503 });
  }
  if (error instanceof ServerMetricsError) {
    const statusMap: Record<string, number> = {
      SERVER_MATCH_AMBIGUOUS: 409,
      ADDRESS_CONFLICT: 409,
      PROVIDER_INVENTORY_UNAVAILABLE: 503,
    };
    const status = statusMap[error.code];
    if (status === undefined) {
      // Unknown ServerMetricsError code — falls through to 500, so this
      // is an unexpected path worth persisting (see header comment).
      logUnexpectedError(workspaceId, error);
    }
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: status ?? 500 },
    );
  }
  if (error instanceof CredentialDeleteConflictError) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: 409 },
    );
  }
  if (error instanceof AppConnectionSecretReentryError) {
    return jsonResponse(
      { error: error.code, field: error.field },
      { status: 409 },
    );
  }
  if (error instanceof AppConnectionChangedError) {
    return jsonResponse({ error: error.code }, { status: 409 });
  }
  if (error instanceof WebhookTokenNotFoundError) {
    return jsonResponse({ error: error.code }, { status: 404 });
  }
  if (error instanceof WebhookTokenRevokedError) {
    return jsonResponse({ error: error.code }, { status: 409 });
  }
  if (error instanceof WebhookTokenActiveError) {
    return jsonResponse({ error: error.code }, { status: 409 });
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2003") {
      return jsonResponse(
        { error: "Referenced resource does not exist." },
        { status: 400 },
      );
    }
    if (error.code === "P2025") {
      return jsonResponse({ error: "Resource not found." }, { status: 404 });
    }
  }
  // Genuinely unrecognized error — surfaces as an unlogged-by-default 500
  // to the caller, so persist it here before rethrowing.
  logUnexpectedError(workspaceId, error);
  throw error;
}

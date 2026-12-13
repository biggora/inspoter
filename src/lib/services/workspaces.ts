import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import {
  Prisma,
  type Operator,
  type ProviderSnapshotKind,
  type Workspace,
  type WorkspaceMember,
} from "@/generated/prisma/client";

export interface CreateWorkspaceInput {
  name: string;
}

export interface UpdateWorkspaceInput {
  name: string;
}

export interface AddMemberInput {
  username: string;
  password?: string;
}

export type MemberWithOperator = WorkspaceMember & {
  operator: Pick<Operator, "id" | "username">;
};

export class WorkspaceNotFoundError extends Error {
  constructor(id: string) {
    super(`Workspace not found: ${id}`);
    this.name = "WorkspaceNotFoundError";
  }
}

export class WorkspaceAuthorizationError extends Error {
  constructor(message = "You are not authorized to perform this action") {
    super(message);
    this.name = "WorkspaceAuthorizationError";
  }
}

export class LastOwnerError extends Error {
  constructor(message = "Cannot remove the last owner of a workspace") {
    super(message);
    this.name = "LastOwnerError";
  }
}

export class LastMemberError extends Error {
  constructor(message = "Cannot remove the last member of a workspace") {
    super(message);
    this.name = "LastMemberError";
  }
}

export class LastWorkspaceError extends Error {
  constructor(message = "Cannot delete the only workspace you belong to") {
    super(message);
    this.name = "LastWorkspaceError";
  }
}

export class WorkspaceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceValidationError";
  }
}

const MAX_NAME_LENGTH = 100;
const MAX_SLUG_ATTEMPTS = 10;

function validateName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new WorkspaceValidationError("Workspace name cannot be empty");
  }
  if (trimmed.length > MAX_NAME_LENGTH) {
    throw new WorkspaceValidationError(
      `Workspace name cannot exceed ${MAX_NAME_LENGTH} characters`,
    );
  }
  return trimmed;
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || `workspace-${randomUUID().slice(0, 8)}`;
}

function slugCandidate(name: string, attempt: number): string {
  const baseSlug = slugify(name);
  return attempt === 0 ? baseSlug : `${baseSlug}-${attempt}`;
}

function isWorkspaceSlugConflict(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002"
  ) {
    return false;
  }
  const target = error.meta?.target;
  // @prisma/adapter-pg 7.10+ reports the violated index here, not `target`.
  const driverIndex = (
    error.meta?.driverAdapterError as
      { cause?: { constraint?: { index?: unknown } } } | undefined
  )?.cause?.constraint?.index;
  return (
    target === "Workspace_slug_key" ||
    driverIndex === "Workspace_slug_key" ||
    (Array.isArray(target) && target.length === 1 && target[0] === "slug") ||
    (error.meta?.modelName === "Workspace" && error.message.includes("`slug`"))
  );
}

async function findWorkspaceOrThrow(id: string): Promise<Workspace> {
  const workspace = await db.workspace.findUnique({ where: { id } });
  if (!workspace) throw new WorkspaceNotFoundError(id);
  return workspace;
}

async function findMembershipOrThrow(
  workspaceId: string,
  operatorId: string,
): Promise<WorkspaceMember> {
  const membership = await db.workspaceMember.findUnique({
    where: { workspaceId_operatorId: { workspaceId, operatorId } },
  });
  if (!membership) {
    throw new WorkspaceAuthorizationError("Not a member of this workspace");
  }
  return membership;
}

async function requireOwner(
  workspaceId: string,
  operatorId: string,
): Promise<WorkspaceMember> {
  const membership = await findMembershipOrThrow(workspaceId, operatorId);
  if (membership.role !== "OWNER") {
    throw new WorkspaceAuthorizationError(
      "Only the workspace owner can perform this action",
    );
  }
  return membership;
}

export async function assertMembership(
  workspaceId: string,
  operatorId: string,
): Promise<void> {
  await findWorkspaceOrThrow(workspaceId);
  await findMembershipOrThrow(workspaceId, operatorId);
}

export async function createWorkspace(
  operatorId: string,
  input: CreateWorkspaceInput,
): Promise<Workspace> {
  const name = validateName(input.name);
  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${operatorId}))`;
        return tx.workspace.create({
          data: {
            name,
            slug: slugCandidate(name, attempt),
            members: { create: { operatorId, role: "OWNER" } },
          },
        });
      });
    } catch (error) {
      if (!isWorkspaceSlugConflict(error)) throw error;
    }
  }
  throw new WorkspaceValidationError(
    "Could not generate a unique workspace slug, please try a different name",
  );
}

export async function ensureDefaultWorkspace(
  operatorId: string,
  defaultName: string,
): Promise<Workspace> {
  const name = validateName(defaultName);
  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${operatorId}))`;

        const membership = await tx.workspaceMember.findFirst({
          where: { operatorId },
        });
        if (membership) {
          return tx.workspace.findUniqueOrThrow({
            where: { id: membership.workspaceId },
          });
        }

        return tx.workspace.create({
          data: {
            name,
            slug: slugCandidate(name, attempt),
            members: { create: { operatorId, role: "OWNER" } },
          },
        });
      });
    } catch (error) {
      if (!isWorkspaceSlugConflict(error)) throw error;
    }
  }
  throw new WorkspaceValidationError(
    "Could not generate a unique workspace slug, please try a different name",
  );
}

export async function listForOperator(
  operatorId: string,
): Promise<Workspace[]> {
  const memberships = await db.workspaceMember.findMany({
    where: { operatorId },
    include: { workspace: true },
    orderBy: { joinedAt: "asc" },
  });
  // The include is a second query: a workspace deleted between the two reads
  // comes back as null despite the type, so drop it rather than hand the
  // switcher a null entry.
  return memberships.flatMap((m) => (m.workspace ? [m.workspace] : []));
}

export async function updateWorkspace(
  id: string,
  operatorId: string,
  input: UpdateWorkspaceInput,
): Promise<Workspace> {
  await findWorkspaceOrThrow(id);
  await requireOwner(id, operatorId);
  const name = validateName(input.name);
  return db.workspace.update({
    where: { id },
    data: { name },
  });
}

export async function setHiddenSections(
  id: string,
  operatorId: string,
  hiddenSections: string[],
): Promise<Workspace> {
  await findWorkspaceOrThrow(id);
  await requireOwner(id, operatorId);
  return db.workspace.update({
    where: { id },
    data: { hiddenSections },
  });
}

export async function setTimeZone(
  id: string,
  operatorId: string,
  timeZone: string,
): Promise<Workspace> {
  await findWorkspaceOrThrow(id);
  await requireOwner(id, operatorId);
  return db.workspace.update({ where: { id }, data: { timeZone } });
}

// Section-wide kill switch for the background provider-listing refresh
// (provider-snapshot-scheduler.ts). Owner-only, like section visibility above:
// it changes how often the workspace's provider quota is spent.
export async function setAutoRefreshDisabledKinds(
  id: string,
  operatorId: string,
  disabledKinds: ProviderSnapshotKind[],
): Promise<Workspace> {
  await findWorkspaceOrThrow(id);
  await requireOwner(id, operatorId);
  return db.workspace.update({
    where: { id },
    data: { autoRefreshDisabledKinds: disabledKinds },
  });
}

// Returns the deleted row so callers can journal the removal (its name is
// gone from the DB by the time they need it).
export async function deleteWorkspace(
  id: string,
  operatorId: string,
): Promise<Workspace> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${operatorId}))`;
    const workspace = await tx.workspace.findUnique({ where: { id } });
    if (!workspace) throw new WorkspaceNotFoundError(id);
    const membership = await tx.workspaceMember.findUnique({
      where: { workspaceId_operatorId: { workspaceId: id, operatorId } },
    });
    if (!membership || membership.role !== "OWNER") {
      throw new WorkspaceAuthorizationError(
        "Only the workspace owner can perform this action",
      );
    }
    const otherMemberships = await tx.workspaceMember.count({
      where: { operatorId, workspaceId: { not: id } },
    });
    if (otherMemberships === 0) throw new LastWorkspaceError();
    await tx.localServer.deleteMany({ where: { workspaceId: id } });
    return tx.workspace.delete({ where: { id } });
  });
}

export async function listMembers(
  workspaceId: string,
): Promise<MemberWithOperator[]> {
  return db.workspaceMember.findMany({
    where: { workspaceId },
    include: { operator: { select: { id: true, username: true } } },
    orderBy: { joinedAt: "asc" },
  });
}

export type AvailableOperator = Pick<Operator, "id" | "username" | "email">;

export async function searchAvailableOperators(
  workspaceId: string,
  requestingOperatorId: string,
  query?: string,
): Promise<AvailableOperator[]> {
  await findWorkspaceOrThrow(workspaceId);
  await requireOwner(workspaceId, requestingOperatorId);

  const existingMembers = await db.workspaceMember.findMany({
    where: { workspaceId },
    select: { operatorId: true },
  });
  const excludeIds = existingMembers.map((m) => m.operatorId);

  const where: Prisma.OperatorWhereInput = {
    id: { notIn: excludeIds },
  };

  if (query && query.trim().length > 0) {
    const q = query.trim();
    where.OR = [
      { username: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
    ];
  }

  return db.operator.findMany({
    where,
    select: { id: true, username: true, email: true },
    orderBy: { username: "asc" },
    take: 50,
  });
}

export async function addMember(
  workspaceId: string,
  input: AddMemberInput,
  requestingOperatorId: string,
): Promise<WorkspaceMember> {
  await findWorkspaceOrThrow(workspaceId);
  await requireOwner(workspaceId, requestingOperatorId);

  let operator = await db.operator.findUnique({
    where: { username: input.username },
  });

  if (!operator && input.password) {
    let passwordHash: string;
    try {
      passwordHash = await hashPassword(input.password);
    } catch (error) {
      if (error instanceof Error) {
        throw new WorkspaceValidationError(error.message);
      }
      throw error;
    }
    operator = await db.operator.create({
      data: { username: input.username, passwordHash },
    });
  }

  if (!operator) {
    throw new WorkspaceValidationError(
      "User not found and no password provided to create one",
    );
  }

  return db.workspaceMember.create({
    data: { workspaceId, operatorId: operator.id, role: "MEMBER" },
  });
}

export async function removeMember(
  workspaceId: string,
  memberId: string,
  requestingOperatorId: string,
): Promise<void> {
  await findWorkspaceOrThrow(workspaceId);
  await requireOwner(workspaceId, requestingOperatorId);

  const target = await db.workspaceMember.findUnique({
    where: { id: memberId },
  });
  if (!target || target.workspaceId !== workspaceId) {
    throw new WorkspaceNotFoundError(memberId);
  }

  const totalMembers = await db.workspaceMember.count({
    where: { workspaceId },
  });
  if (totalMembers <= 1) {
    throw new LastMemberError();
  }

  if (target.role === "OWNER") {
    const ownerCount = await db.workspaceMember.count({
      where: { workspaceId, role: "OWNER" },
    });
    if (ownerCount <= 1) {
      throw new LastOwnerError();
    }
  }

  await db.workspaceMember.delete({ where: { id: memberId } });

  const removedOperator = await db.operator.findUnique({
    where: { id: target.operatorId },
    select: { defaultWorkspaceId: true },
  });
  if (removedOperator?.defaultWorkspaceId === workspaceId) {
    await db.operator.update({
      where: { id: target.operatorId },
      data: { defaultWorkspaceId: null },
    });
  }
}

export async function setDefaultWorkspace(
  operatorId: string,
  workspaceId: string,
): Promise<void> {
  await findWorkspaceOrThrow(workspaceId);
  await findMembershipOrThrow(workspaceId, operatorId);
  await db.operator.update({
    where: { id: operatorId },
    data: { defaultWorkspaceId: workspaceId },
  });
}

export async function clearDefaultWorkspace(operatorId: string): Promise<void> {
  await db.operator.update({
    where: { id: operatorId },
    data: { defaultWorkspaceId: null },
  });
}

import type { Access, ProposalRequirement } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuditContext, recordAudit } from '../audit/auditService';
import type { GrantDb } from '../workspace/db/workspaceDatabase';
import type { ChangePolicyDb } from './db/changePolicyDatabase';

const MUST_PROPOSE = 'Changes must be proposed for review; save is not available to you';

/**
 * What the workspace's change policy requires of the user: that all they do is proposed when they
 * are named or hold a named role, and that values of the named attribute groups are proposed by
 * everyone. Undefined when it requires nothing.
 */
export const proposalsFor = async (
  db: DatabaseAdapter,
  workspaceId: string,
  userId: string,
  grants: readonly Pick<GrantDb, 'role_id'>[]
): Promise<ProposalRequirement | undefined> => {
  const policy = await db.changePolicy.getPolicy(workspaceId);
  const all =
    policy.user_ids.includes(userId) ||
    grants.some(grant => policy.role_ids.includes(grant.role_id));
  if (!all && policy.attribute_group_ids.length === 0) return undefined;
  return { all, attributeGroups: policy.attribute_group_ids };
};

/** The access with the policy that applies to the user, as every direct write is held to it. */
export const withProposals = async (
  db: DatabaseAdapter,
  workspaceId: string,
  userId: string,
  grants: readonly Pick<GrantDb, 'role_id'>[],
  access: Access
): Promise<Access> => {
  const proposals = await proposalsFor(db, workspaceId, userId, grants);
  return proposals === undefined ? access : { ...access, proposals };
};

/** Whether the user must propose, rather than save, a change of values in these attribute groups. */
export const mustPropose = (access: Access, attributeGroups: readonly string[] = []) => {
  const required = access.proposals;
  if (required === undefined) return false;
  return required.all || attributeGroups.some(group => required.attributeGroups.includes(group));
};

/** Refuses a direct write that the change policy requires the user to propose instead. */
export const requireDirectWrite = (access: Access, attributeGroups: readonly string[] = []) => {
  if (mustPropose(access, attributeGroups)) {
    throw new ORPCError('FORBIDDEN', { message: MUST_PROPOSE });
  }
};

/**
 * The people who can approve proposals in the workspace now that the policy applies: active
 * persons who hold `data.approve` for the whole workspace and are not made to propose themselves,
 * and platform administrators who are not named.
 */
const approvers = async (db: DatabaseAdapter, workspace: string, policy: ChangePolicyDb) => {
  const users = new Map((await db.auth.listUsers()).map(user => [user.id, user]));
  const people = new Set<string>();
  for (const grant of await db.workspaces.listMemberGrants(workspace)) {
    const user = users.get(grant.user_id);
    if (
      user?.is_active &&
      (user.kind ?? 'person') === 'person' &&
      grant.capabilities.includes('data.approve') &&
      grant.catalogs.length === 0 &&
      grant.locales.length === 0 &&
      grant.attribute_groups.length === 0 &&
      !policy.user_ids.includes(user.id) &&
      !policy.role_ids.includes(grant.role_id)
    ) {
      people.add(user.id);
    }
  }
  for (const user of users.values()) {
    if (user.is_active && user.is_admin && !policy.user_ids.includes(user.id)) people.add(user.id);
  }
  return people.size;
};

const isEmpty = (policy: ChangePolicyDb) =>
  policy.role_ids.length === 0 &&
  policy.user_ids.length === 0 &&
  policy.attribute_group_ids.length === 0;

/** The policy as the audit log shows it: what it names, by name. */
const described = async (db: DatabaseAdapter, workspace: string, policy: ChangePolicyDb) => {
  const roles = new Map((await db.workspaces.listRoles(workspace)).map(role => [role.id, role]));
  const groups = new Map(
    (await db.attributes.listGroups(workspace)).map(group => [group.id, group])
  );
  const users = new Map((await db.auth.listUsers()).map(user => [user.id, user]));
  return {
    roles: policy.role_ids.map(id => roles.get(id)?.label ?? id),
    users: policy.user_ids.map(id => users.get(id)?.display_name ?? id),
    attribute_groups: policy.attribute_group_ids.map(id => groups.get(id)?.label ?? id)
  };
};

/**
 * Replaces the policy and logs it, in the transaction the caller is in. Refused when it would
 * leave nobody who can approve what the people it names propose.
 */
export const savePolicy = async (
  tx: DatabaseAdapter,
  context: AuditContext,
  policy: ChangePolicyDb
) => {
  const workspace = context.workspaceId;
  const before = await tx.changePolicy.getPolicy(workspace);
  const wanted: ChangePolicyDb = {
    role_ids: [...policy.role_ids].sort(),
    user_ids: [...policy.user_ids].sort(),
    attribute_group_ids: [...policy.attribute_group_ids].sort()
  };
  try {
    await tx.changePolicy.setPolicy(workspace, wanted);
  } catch (error) {
    if (error instanceof DatabaseError && error.code === 'foreign') {
      throw new ORPCError('BAD_REQUEST', { message: 'Unknown role, user or attribute group' });
    }
    throw error;
  }
  if (!isEmpty(wanted) && (await approvers(tx, workspace, wanted)) === 0) {
    throw new ORPCError('CONFLICT', {
      message: 'Somebody who can approve changes must be left out of the policy'
    });
  }
  if (isDeepStrictEqual(before, wanted)) return wanted;
  await recordAudit(tx, context, [
    {
      kind: 'change_policy',
      targetId: workspace,
      action: isEmpty(before) ? 'create' : isEmpty(wanted) ? 'delete' : 'update',
      ...(isEmpty(before) ? {} : { old: await described(tx, workspace, before) }),
      ...(isEmpty(wanted) ? {} : { new: await described(tx, workspace, wanted) })
    }
  ]);
  return wanted;
};

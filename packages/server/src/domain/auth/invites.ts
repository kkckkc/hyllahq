import { randomUUID } from 'node:crypto';
import { authorize } from '@hyllahq/api-types/permissions';
import { unmetPasswordRules, passwordProblem } from '@hyllahq/api-types/passwordPolicy';
import { ORPCError } from '@orpc/server';
import type { PasswordHasher } from '../../auth/passwordHasher';
import type { DatabaseAdapter } from '../../db/database';
import { orConflict } from '../../utils/orpcHelpers';
import { toAccess } from '../workspace/access';
import { setMemberGrants } from '../workspace/membersOrpc';
import type { InviteDb, UserDbResult } from './db/authDatabase';
import { hashLinkToken } from './authLinks';
import { recordSecurityEvent } from './securityEvents';

const unavailable = () => new ORPCError('NOT_FOUND', { message: 'This invite is no longer valid' });

/**
 * The invite behind a link, if it can still be used: pending, not expired, and sent by someone
 * who may still manage members.
 */
export const openInvite = async (
  db: DatabaseAdapter,
  token: string
): Promise<
  | { status: 'valid'; invite: InviteDb; inviter: UserDbResult }
  | { status: 'expired' | 'unavailable' }
> => {
  const invite = await db.auth.getInviteByTokenHash(hashLinkToken(token));
  if (invite?.status !== 'pending') return { status: 'unavailable' };
  if (invite.expires_at <= new Date()) return { status: 'expired' };
  const inviter = await db.auth.getUser(invite.invited_by);
  if (!inviter?.is_active) return { status: 'unavailable' };
  const access = toAccess(
    inviter,
    await db.workspaces.listUserGrants(inviter.id, invite.workspace_id)
  );
  if (!authorize(access, 'members.manage')) return { status: 'unavailable' };
  return { status: 'valid', invite, inviter };
};

const requireOpenInvite = async (db: DatabaseAdapter, token: string) => {
  const found = await openInvite(db, token);
  if (found.status !== 'valid') throw unavailable();
  return found.invite;
};

/** Takes the invite and gives the user its roles; a member already keeps what they hold. */
const redeem = async (tx: DatabaseAdapter, invite: InviteDb, user: UserDbResult) => {
  // First, so that of two concurrent accepts only one gets further
  if (!(await tx.auth.closeInvite(invite.id, 'accepted'))) throw unavailable();
  if (invite.supplier_id !== null) {
    // A supplier's person belongs to the supplier and has no role in the workspace
    const supplier = await tx.suppliers.getSupplier(invite.workspace_id, invite.supplier_id);
    if (supplier === null) throw unavailable();
    await tx.suppliers.addSupplierUser(supplier.id, user.id, new Date());
    return;
  }
  const held = await tx.workspaces.listUserGrants(user.id, invite.workspace_id);
  if (held.length === 0) {
    try {
      await setMemberGrants(tx, invite.invited_by, invite.workspace_id, user, invite);
    } catch (error) {
      // A role or limit that was removed after the invite was sent
      if (error instanceof ORPCError && error.status === 400) throw unavailable();
      throw error;
    }
  }
};

const accepted = (db: DatabaseAdapter, workspaceId: string, user: UserDbResult) =>
  recordSecurityEvent(db, {
    workspaceId,
    type: 'invite_accepted',
    username: user.username,
    user_id: user.id,
    client_ip: null
  });

/** Creates the account of someone invited, signing in with the address the invite went to. */
export const acceptInviteAsNewUser = async (
  db: DatabaseAdapter,
  passwordHasher: PasswordHasher,
  input: { token: string; name: string; password: string }
) => {
  const invite = await requireOpenInvite(db, input.token);
  const workspace = await db.workspaces.getWorkspace(invite.workspace_id);
  const unmet = unmetPasswordRules(input.password, [input.name, invite.email, workspace?.name]);
  if (unmet.length > 0) {
    throw new ORPCError('BAD_REQUEST', { message: passwordProblem(unmet) });
  }
  const hasAccount = () =>
    new ORPCError('CONFLICT', { message: 'You already have an account: sign in to accept' });
  if (await db.auth.getUserByEmail(invite.email)) throw hasAccount();

  const passwordHash = await passwordHasher.hash(input.password);
  const user = await db.core.transaction(async tx => {
    const now = new Date();
    const created = await orConflict(
      tx.auth.createUser({
        id: randomUUID(),
        username: invite.email,
        email: invite.email,
        display_name: input.name,
        auth_provider: 'local',
        password_hash: passwordHash,
        is_active: true,
        is_admin: false,
        created_at: now,
        updated_at: now
      }),
      'Username or email'
    );
    await redeem(tx, invite, created);
    return created;
  });
  await accepted(db, invite.workspace_id, user);
  return { user, workspaceId: invite.workspace_id };
};

/** For someone who already has an account: they must be signed in as the invited address. */
export const acceptInviteAsUser = async (
  db: DatabaseAdapter,
  user: UserDbResult,
  token: string
) => {
  const invite = await requireOpenInvite(db, token);
  if (user.email?.toLowerCase() !== invite.email) {
    throw new ORPCError('FORBIDDEN', {
      message: 'This invite was sent to another email address than the one of this account'
    });
  }
  await db.core.transaction(tx => redeem(tx, invite, user));
  await accepted(db, invite.workspace_id, user);
  return { workspaceId: invite.workspace_id };
};

export const declineInvite = async (db: DatabaseAdapter, token: string) => {
  const invite = await requireOpenInvite(db, token);
  if (!(await db.auth.closeInvite(invite.id, 'declined'))) throw unavailable();
  await recordSecurityEvent(db, {
    workspaceId: invite.workspace_id,
    type: 'invite_declined',
    username: invite.email,
    user_id: null,
    client_ip: null
  });
};

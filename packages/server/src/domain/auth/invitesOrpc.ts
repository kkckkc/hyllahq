import { randomUUID } from 'node:crypto';
import { invitesContract, type WorkspaceInvite } from '@hyllahq/api-types/invitesContract';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import { isEmailAvailable } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found } from '../../utils/orpcHelpers';
import { inviteEmailJob } from '../email/emailJobs';
import { enqueueJob } from '../jobs/enqueueJob';
import { checkGrantRequest, type GrantRequest } from '../workspace/membersOrpc';
import { unknownLimit } from '../workspace/grantLimits';
import { INVITE_TTL_MS } from './authLinks';
import type { InviteDb } from './db/authDatabase';
import { recordSecurityEvent } from './securityEvents';

type Context = AppDependencies & { event: AuthenticatedEvent };

const base = implement(invitesContract).$context<Context>().use(enforceAccess);

const toInvite = async (db: DatabaseAdapter, invite: InviteDb): Promise<WorkspaceInvite> => ({
  id: invite.id,
  email: invite.email,
  roles: invite.roles,
  scoped_roles: invite.scoped_roles,
  status:
    invite.status === 'declined'
      ? 'declined'
      : invite.expires_at <= new Date()
        ? 'expired'
        : 'pending',
  invited_by: (await db.auth.getUser(invite.invited_by))?.display_name ?? '',
  created_at: invite.created_at.toISOString(),
  expires_at: invite.expires_at.toISOString(),
  sent_at: invite.sent_at?.toISOString() ?? null,
  send_failed: invite.send_failed
});

const requireEmail = (context: Context) => {
  if (!isEmailAvailable(context.config)) {
    throw new ORPCError('BAD_REQUEST', { message: 'Email is not set up on this server' });
  }
};

/** Everything accepting would check, so that a bad invite is refused when it is made. */
const checkInvitedGrants = async (db: DatabaseAdapter, workspace: string, grants: GrantRequest) => {
  await checkGrantRequest(db, workspace, grants);
  for (const id of grants.roles) {
    if (!(await db.workspaces.getRole(workspace, id))) {
      throw new ORPCError('BAD_REQUEST', { message: 'Unknown role' });
    }
  }
  for (const grant of grants.scoped_roles) {
    const problem = await unknownLimit(db, workspace, grant);
    if (problem !== null) throw new ORPCError('BAD_REQUEST', { message: problem });
  }
};

/** An invite of this workspace that has not been accepted or revoked. */
const openInviteOf = async (db: DatabaseAdapter, workspace: string, id: string) => {
  const invite = await db.auth.getInvite(id);
  const open = invite?.status === 'pending' || invite?.status === 'declined';
  return found(
    open && invite.workspace_id === workspace && invite.supplier_id === null ? invite : null,
    'Invite not found'
  );
};

const recordInviteEvent = (
  db: DatabaseAdapter,
  context: Context,
  type: 'invite_created' | 'invite_revoked',
  workspaceId: string,
  email: string
) =>
  recordSecurityEvent(db, {
    workspaceId,
    type,
    username: email,
    user_id: null,
    actor_user_id: context.event.context.user.id,
    client_ip: null
  });

const router = base.router({
  invites: {
    list: base.invites.list.handler(async ({ input, context }) =>
      Promise.all(
        (await context.db.auth.listOpenInvites(input.workspace)).map(invite =>
          toInvite(context.db, invite)
        )
      )
    ),

    create: base.invites.create.handler(async ({ input, context }) => {
      requireEmail(context);
      const { db } = context;
      const { workspace, email, roles, scoped_roles } = input;
      await checkInvitedGrants(db, workspace, { roles, scoped_roles });

      // A member is someone the caller can already see in the member list. Whether an address
      // that is no member has an account is not told: the answer is the same either way
      const user = await db.auth.getUserByEmail(email);
      if (user && (await db.workspaces.listUserGrants(user.id, workspace)).length > 0) {
        throw new ORPCError('CONFLICT', { message: 'This person is already a member' });
      }

      const now = new Date();
      const invite: InviteDb = {
        id: randomUUID(),
        workspace_id: workspace,
        email,
        roles,
        scoped_roles,
        token_hash: null,
        status: 'pending',
        invited_by: context.event.context.user.id,
        created_at: now,
        expires_at: new Date(now.getTime() + INVITE_TTL_MS),
        sent_at: null,
        send_failed: false,
        supplier_id: null
      };
      await db.core.transaction(async tx => {
        const pending = await tx.auth.getPendingInvite(workspace, email);
        if (pending && pending.expires_at > now) {
          throw new ORPCError('CONFLICT', { message: 'This address already has a pending invite' });
        }
        // Expired and declined ones make way for the new one
        for (const old of await tx.auth.listOpenInvites(workspace)) {
          if (old.email === email) {
            await tx.auth.closeInvite(old.id, 'revoked', ['pending', 'declined']);
          }
        }
        await tx.auth.createInvite(invite);
        await enqueueJob(tx, inviteEmailJob, { inviteId: invite.id });
      });
      await recordInviteEvent(db, context, 'invite_created', input.workspace, email);
      return toInvite(db, invite);
    }),

    resend: base.invites.resend.handler(async ({ input, context }) => {
      requireEmail(context);
      const { db } = context;
      const invite = await openInviteOf(db, input.workspace, input.invite_id);
      if (invite.status !== 'pending') {
        throw new ORPCError('BAD_REQUEST', {
          message: 'The invite was declined; send a new one instead'
        });
      }
      await db.core.transaction(async tx => {
        await tx.auth.updateInvite(invite.id, {
          token_hash: null,
          expires_at: new Date(Date.now() + INVITE_TTL_MS),
          sent_at: null,
          send_failed: false
        });
        await enqueueJob(tx, inviteEmailJob, { inviteId: invite.id });
      });
      return toInvite(db, (await db.auth.getInvite(invite.id))!);
    }),

    revoke: base.invites.revoke.handler(async ({ input, context }) => {
      const { db } = context;
      const invite = await openInviteOf(db, input.workspace, input.invite_id);
      await db.auth.closeInvite(invite.id, 'revoked', ['pending', 'declined']);
      await recordInviteEvent(db, context, 'invite_revoked', input.workspace, invite.email);
      return { ok: true };
    })
  }
});

export const createInvitesHandler = (deps: AppDependencies) =>
  createOrpcHandler(router, event => ({
    ...deps,
    event: event as AuthenticatedEvent
  }));

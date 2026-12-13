import { randomUUID } from 'node:crypto';
import { usersContract, type ManagedUser } from '@hyllahq/api-types/usersContract';
import { implement, ORPCError, os } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict } from '../../utils/orpcHelpers';
import type { UserDbResult } from './db/authDatabase';
import { requireAcceptablePassword } from './passwordChecks';
import { recordSecurityEvent } from './securityEvents';

type Context = AppDependencies & { event: AuthenticatedEvent };

const base = implement(usersContract).$context<Context>().use(enforceAccess);

/** Only administrators may call these, which `enforceAccess` checks; the identity provider may own the users. */
const requireLocalUsers = os.$context<Context>().middleware(({ context, next }) => {
  if (context.config.authMode !== 'local') {
    throw new ORPCError('FORBIDDEN', {
      message: 'Users are managed by the identity provider'
    });
  }
  return next();
});

const toManagedUser = (user: UserDbResult): ManagedUser => ({
  id: user.id,
  username: user.username,
  email: user.email,
  display_name: user.display_name,
  auth_provider: user.auth_provider,
  is_active: user.is_active,
  is_admin: user.is_admin,
  created_at: user.created_at.toISOString(),
  last_login_at: user.last_login_at?.toISOString() ?? null
});

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** Only accounts that use a password stored here can have it set. */
const requireLocal = (user: UserDbResult) => {
  if (user.auth_provider !== 'local') {
    throw badRequest('This account is managed by an external identity provider');
  }
};

const emailTaken = async (context: Context, email: string | null, userId?: string) => {
  if (!email) return;
  const existing = await context.db.auth.getUserByEmail(email);
  if (existing && existing.id !== userId) {
    throw new ORPCError('CONFLICT', { message: 'Email is already in use' });
  }
};

/** A person; service accounts are managed in their workspace, so they are missing here. */
const personOf = async (db: DatabaseAdapter, id: string) => {
  const user = await db.auth.getUser(id);
  return user?.kind === 'person' ? user : null;
};

const router = base.router({
  users: {
    list: base.users.list.use(requireLocalUsers).handler(async ({ context }) =>
      // Service accounts are managed in their workspace
      (await context.db.auth.listUsers()).filter(user => user.kind === 'person').map(toManagedUser)
    ),

    create: base.users.create.use(requireLocalUsers).handler(async ({ input, context }) => {
      const { db, passwordHasher } = context;
      await emailTaken(context, input.email);
      requireAcceptablePassword(input.password, input);
      const now = new Date();
      const user = await orConflict(
        db.auth.createUser({
          id: randomUUID(),
          username: input.username,
          email: input.email,
          display_name: input.display_name ?? input.username,
          auth_provider: 'local',
          password_hash: await passwordHasher.hash(input.password),
          is_active: true,
          is_admin: input.is_admin,
          created_at: now,
          updated_at: now
        }),
        'Username or email'
      );
      await recordSecurityEvent(db, {
        type: 'user_created',
        username: user.username,
        user_id: user.id,
        client_ip: null
      });
      return toManagedUser(user);
    }),

    update: base.users.update.use(requireLocalUsers).handler(async ({ input, context }) => {
      const { db, event } = context;
      const { id, ...changes } = input;
      const current = found(await personOf(db, id), 'User not found');

      if (
        id === event.context.user.id &&
        (changes.is_active === false || changes.is_admin === false)
      ) {
        throw badRequest('You cannot deactivate or demote your own account');
      }
      if (changes.email !== undefined) await emailTaken(context, changes.email, id);

      const deactivating = changes.is_active === false && current.is_active;
      const updated = found(
        await orConflict(db.auth.updateUser(id, changes, new Date()), 'Email'),
        'User not found'
      );
      if (deactivating) await db.auth.revokeUserRefreshSessions(id, new Date());

      await recordSecurityEvent(db, {
        type: deactivating ? 'user_deactivated' : 'user_updated',
        username: updated.username,
        user_id: updated.id,
        client_ip: null
      });
      return toManagedUser(updated);
    }),

    setPassword: base.users.setPassword
      .use(requireLocalUsers)
      .handler(async ({ input, context }) => {
        const { db, passwordHasher } = context;
        const user = found(await personOf(db, input.id), 'User not found');
        requireLocal(user);
        requireAcceptablePassword(input.password, user);

        const now = new Date();
        await db.auth.updateUser(
          user.id,
          { password_hash: await passwordHasher.hash(input.password) },
          now
        );
        await db.auth.revokeUserRefreshSessions(user.id, now);
        await recordSecurityEvent(db, {
          type: 'password_changed',
          username: user.username,
          user_id: user.id,
          client_ip: null
        });
        return { ok: true };
      })
  }
});

export const createUsersHandler = (deps: AppDependencies) =>
  createOrpcHandler(router, event => ({
    ...deps,
    event: event as AuthenticatedEvent
  }));

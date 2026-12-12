import { randomBytes, randomUUID } from 'node:crypto';
import {
  type ServiceAccount,
  serviceAccountsContract
} from '@hyllahq/api-types/serviceAccountsContract';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createClientIpResolver } from '../../utils/clientIp';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import type { ApiTokenDb } from '../apiTokens/db/apiTokensDatabase';
import { issueApiToken, toApiToken } from '../apiTokens/issueApiToken';
import type { SecurityEventType, UserDbResult } from '../auth/db/authDatabase';
import { recordSecurityEvent } from '../auth/securityEvents';
import { setMemberGrants, toMember } from '../workspace/membersOrpc';

type Context = AppDependencies & {
  event: AuthenticatedEvent;
  resolveClientIp: ReturnType<typeof createClientIpResolver>;
};

const base = implement(serviceAccountsContract).$context<Context>().use(enforceAccess);

/** The provider of service accounts: none, so no sign-in accepts them. */
export const SERVICE_AUTH_PROVIDER = 'service';

/** A readable, unique username: `svc-<name>-<random>`. Nobody signs in with it. */
export const serviceUsername = (displayName: string) => {
  const slug = displayName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  // A name of only symbols leaves nothing to show
  return `svc-${slug === '' ? 'account' : slug}-${randomBytes(4).toString('hex').slice(0, 6)}`;
};

const isLive = (token: ApiTokenDb, now: Date) =>
  token.revoked_at === null && (token.expires_at === null || token.expires_at > now);

const toServiceAccount = async (
  db: DatabaseAdapter,
  workspace: string,
  user: UserDbResult
): Promise<ServiceAccount> => {
  // An account removed from the members keeps existing, holding nothing
  const assignments = (await db.workspaces.listMemberGrants(workspace)).filter(
    grant => grant.user_id === user.id
  );
  const member =
    assignments.length === 0
      ? null
      : toMember(user, assignments, await db.workspaces.listRoles(workspace));
  const tokens = await db.apiTokens.listUserTokens(user.id);
  const now = new Date();
  const lastUse = tokens
    .map(token => token.last_used_at)
    .filter(at => at !== null)
    .reduce<Date | null>((latest, at) => (latest === null || at > latest ? at : latest), null);
  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    is_active: user.is_active,
    roles: member?.roles ?? [],
    scoped_roles: member?.scoped_roles ?? [],
    active_tokens: tokens.filter(token => isLive(token, now)).length,
    last_used_at: lastUse?.toISOString() ?? null,
    created_at: user.created_at.toISOString()
  };
};

/** The service account of the workspace; any other user is missing. */
const requireAccount = async (db: DatabaseAdapter, workspace: string, id: string) => {
  const user = await db.auth.getUser(id);
  if (user?.kind !== 'service' || user.service_workspace_id !== workspace) {
    throw new ORPCError('NOT_FOUND', { message: 'Service account not found' });
  }
  return user;
};

const securityEvent = (
  context: Context,
  type: SecurityEventType,
  user: Pick<UserDbResult, 'id' | 'username'>,
  attribution?: { actor_user_id: string; target_token_id: string }
) =>
  recordSecurityEvent(context.db, {
    ...attribution,
    type,
    username: user.username,
    user_id: user.id,
    client_ip: context.resolveClientIp(
      context.event.req.ip,
      context.event.req.headers.get('x-forwarded-for')
    )
  });

const accounts = base.serviceAccounts;

const router = base.router({
  serviceAccounts: {
    list: accounts.list.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const users = await db.auth.listServiceAccounts(input.workspace);
      return Promise.all(users.map(user => toServiceAccount(db, input.workspace, user)));
    }),

    create: accounts.create.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const now = new Date();
      const user = await db.core.transaction(async tx => {
        const created = await tx.auth.createUser({
          id: randomUUID(),
          username: serviceUsername(input.display_name),
          email: null,
          display_name: input.display_name,
          auth_provider: SERVICE_AUTH_PROVIDER,
          password_hash: null,
          is_active: true,
          is_admin: false,
          created_at: now,
          updated_at: now,
          kind: 'service',
          service_workspace_id: input.workspace
        });
        // Rolls the account back when a role is refused, so no account is left without roles
        await setMemberGrants(tx, context.event.context.user.id, input.workspace, created, input);
        return created;
      });
      await securityEvent(context, 'user_created', user);
      return toServiceAccount(db, input.workspace, user);
    }),

    update: accounts.update.handler(async ({ input, context }) => {
      const { db } = context;
      const current = await requireAccount(db, input.workspace, input.id);
      const deactivating = input.is_active === false && current.is_active;
      const updated = found(
        await db.auth.updateUser(
          current.id,
          {
            ...(input.display_name === undefined ? {} : { display_name: input.display_name }),
            ...(input.is_active === undefined ? {} : { is_active: input.is_active })
          },
          new Date()
        ),
        'Service account not found'
      );
      // Its tokens stop working at once: a token of an inactive user is refused
      await securityEvent(context, deactivating ? 'user_deactivated' : 'user_updated', updated);
      return toServiceAccount(db, input.workspace, updated);
    }),

    listTokens: accounts.listTokens.handler(async ({ input, context }) => {
      const account = await requireAccount(context.db, input.workspace, input.id);
      return (await context.db.apiTokens.listUserTokens(account.id)).map(toApiToken);
    }),

    createToken: accounts.createToken.handler(async ({ input, context }) => {
      const { db } = context;
      const { workspace, id, ...request } = input;
      const account = await requireAccount(db, workspace, id);
      if (!account.is_active) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'The service account is deactivated; reactivate it first'
        });
      }
      const { token, secret } = await issueApiToken(db, {
        owner: account,
        workspace,
        request,
        createdBy: context.event.context.user.id,
        clientIp: context.resolveClientIp(
          context.event.req.ip,
          context.event.req.headers.get('x-forwarded-for')
        )
      });
      return { ...toApiToken(token), token: secret };
    }),

    revokeToken: accounts.revokeToken.handler(async ({ input, context }) => {
      await context.db.core.transaction(async tx => {
        const account = await requireAccount(tx, input.workspace, input.id);
        const token = await tx.apiTokens.getToken(input.token_id);
        if (token?.user_id !== account.id || token.workspace_id !== input.workspace) {
          throw new ORPCError('NOT_FOUND', { message: 'Token not found' });
        }
        if (await tx.apiTokens.revokeToken(token.id, new Date())) {
          await securityEvent({ ...context, db: tx }, 'api_token_revoked', account, {
            actor_user_id: context.event.context.user.id,
            target_token_id: token.id
          });
        }
      });
      return { ok: true };
    })
  }
});

export const createServiceAccountsHandler = (deps: AppDependencies) => {
  const resolveClientIp = createClientIpResolver(deps.config.trustedProxies);
  return createOrpcHandler(router, event => ({
    ...deps,
    event: event as AuthenticatedEvent,
    resolveClientIp
  }));
};

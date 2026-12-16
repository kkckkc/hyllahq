import { randomUUID } from 'node:crypto';
import { authorize, beyondOwner, narrowToOwner } from '@hyllahq/api-types/permissions';
import { webhooksContract } from '@hyllahq/api-types/webhooksContract';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import { type AuthenticatedEvent, isTokenCall } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createClientIpResolver } from '../../utils/clientIp';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import type { SecurityEventType } from '../auth/db/authDatabase';
import { recordSecurityEvent } from '../auth/securityEvents';
import { toAccess } from '../workspace/access';
import { unknownLimit } from '../workspace/grantLimits';
import type { WebhookDb } from './db/webhooksDatabase';
import { pingWebhook, toApiWebhook, webhookGrant } from './webhookDelivery';
import { generateWebhookSecret, webhookUrlProblem } from './webhookSender';

type Context = AppDependencies & {
  event: AuthenticatedEvent;
  resolveClientIp: ReturnType<typeof createClientIpResolver>;
};

const base = implement(webhooksContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });
const notFound = () => new ORPCError('NOT_FOUND', { message: 'Webhook not found' });

/** Webhooks are managed by a person; a system with a token cannot add or change them. */
const refuseTokens = (context: Context) => {
  if (isTokenCall(context.event)) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Webhooks cannot be managed with an API token'
    });
  }
};

/** Workspace administrators see every webhook of the workspace, and can pause or delete them. */
const isWorkspaceAdmin = (context: Context) =>
  authorize(context.event.context.access!, 'members.manage');

/**
 * The webhook, if the caller may do this with it: its owner may do everything, a workspace
 * administrator may look at it, pause, resume and delete it. Others are told it does not exist.
 */
const requireWebhook = async (
  context: Context,
  workspace: string,
  id: string,
  need: 'read' | 'moderate' | 'own'
) => {
  refuseTokens(context);
  const webhook = await context.db.webhooks.getWebhook(workspace, id);
  if (webhook === null) throw notFound();
  if (webhook.user_id === context.event.context.user.id) return webhook;
  if (!isWorkspaceAdmin(context)) throw notFound();
  if (need === 'own') {
    throw new ORPCError('FORBIDDEN', {
      message: 'Only the owner can change this webhook'
    });
  }
  return webhook;
};

const unique = (values: readonly string[]) => [...new Set(values)];

/** Refuses a URL that cannot be delivered to. */
const checkUrl = (context: Context, url: string) => {
  const problem = webhookUrlProblem(url, context.config.webhooks);
  if (problem !== null) throw badRequest(problem);
};

/**
 * Refuses limits that name unknown things or reach records the owner cannot see. Without limits a
 * webhook sees what its owner sees, whatever that is, so there is nothing to refuse.
 */
const checkLimits = async (
  context: Context,
  workspace: string,
  limits: Pick<WebhookDb, 'catalogs' | 'locales' | 'attribute_groups'>
) => {
  const unknown = await unknownLimit(context.db, workspace, limits);
  if (unknown !== null) throw badRequest(unknown);
  if (limits.catalogs.length + limits.locales.length + limits.attribute_groups.length === 0) return;
  const { user } = context.event.context;
  const owned = toAccess(user, await context.db.workspaces.listUserGrants(user.id, workspace));
  const requested = webhookGrant(limits);
  if (beyondOwner(requested, narrowToOwner(requested, owned)).length > 0) {
    throw new ORPCError('FORBIDDEN', {
      message: 'A webhook cannot be limited to records you do not have access to'
    });
  }
};

const securityEvent = (context: Context, workspaceId: string, type: SecurityEventType) => {
  const { user } = context.event.context;
  return recordSecurityEvent(context.db, {
    workspaceId,
    type,
    username: user.username,
    user_id: user.id,
    client_ip: context.resolveClientIp(
      context.event.req.ip,
      context.event.req.headers.get('x-forwarded-for')
    )
  });
};

/** Delivery starts over from the position: failures are forgotten and it is due at once. */
const freshStart = (webhook: WebhookDb, at: Date): WebhookDb => ({
  ...webhook,
  status: 'active',
  status_reason: null,
  failure_count: 0,
  failing_since: null,
  next_attempt_at: at,
  updated_at: at
});

const save = async (context: Context, webhook: WebhookDb) => {
  if (!(await context.db.webhooks.updateWebhook(webhook))) throw notFound();
  return toApiWebhook(webhook);
};

const router = base.router({
  webhooks: {
    list: base.webhooks.list.handler(async ({ input, context }) => {
      refuseTokens(context);
      await requireWorkspace(context.db, input.workspace);
      const owner = isWorkspaceAdmin(context) ? undefined : context.event.context.user.id;
      return (await context.db.webhooks.listWebhooks(input.workspace, owner)).map(toApiWebhook);
    }),

    get: base.webhooks.get.handler(async ({ input, context }) =>
      toApiWebhook(await requireWebhook(context, input.workspace, input.id, 'read'))
    ),

    create: base.webhooks.create.handler(async ({ input, context }) => {
      refuseTokens(context);
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      checkUrl(context, input.url);
      const limits = {
        catalogs: unique(input.catalogs),
        locales: unique(input.locales),
        attribute_groups: unique(input.attribute_groups)
      };
      await checkLimits(context, input.workspace, limits);
      const now = new Date();
      const webhook: WebhookDb = {
        id: randomUUID(),
        workspace_id: input.workspace,
        user_id: context.event.context.user.id,
        name: input.name,
        url: input.url,
        secret: generateWebhookSecret(),
        topics: unique(input.topics) as WebhookDb['topics'],
        ...limits,
        status: 'active',
        status_reason: null,
        position: input.start === 'now' ? await db.events.headSequence(input.workspace) : 0,
        failure_count: 0,
        failing_since: null,
        next_attempt_at: now,
        last_delivery_at: null,
        last_error: null,
        created_at: now,
        updated_at: now
      };
      await db.webhooks.createWebhook(webhook);
      await securityEvent(context, input.workspace, 'webhook_created');
      return { ...toApiWebhook(webhook), secret: webhook.secret };
    }),

    update: base.webhooks.update.handler(async ({ input, context }) => {
      const onlyStatus = Object.entries(input).every(
        ([key, value]) => ['workspace', 'id', 'status'].includes(key) || value === undefined
      );
      const existing = await requireWebhook(
        context,
        input.workspace,
        input.id,
        onlyStatus ? 'moderate' : 'own'
      );
      const now = new Date();
      let updated: WebhookDb = {
        ...existing,
        name: input.name ?? existing.name,
        url: input.url ?? existing.url,
        topics: input.topics ? (unique(input.topics) as WebhookDb['topics']) : existing.topics,
        catalogs: input.catalogs ? unique(input.catalogs) : existing.catalogs,
        locales: input.locales ? unique(input.locales) : existing.locales,
        attribute_groups: input.attribute_groups
          ? unique(input.attribute_groups)
          : existing.attribute_groups,
        updated_at: now
      };
      if (input.url !== undefined) checkUrl(context, updated.url);
      if (input.catalogs || input.locales || input.attribute_groups) {
        await checkLimits(context, input.workspace, updated);
      }
      if (input.status === 'active' && existing.status !== 'active') {
        updated = freshStart(updated, now);
      } else if (input.status === 'paused' && existing.status !== 'paused') {
        updated = {
          ...updated,
          status: 'paused',
          status_reason: `Paused by ${context.event.context.user.display_name ?? context.event.context.user.username}`
        };
      }
      return save(context, updated);
    }),

    delete: base.webhooks.delete.handler(async ({ input, context }) => {
      await requireWebhook(context, input.workspace, input.id, 'moderate');
      if (!(await context.db.webhooks.deleteWebhook(input.workspace, input.id))) throw notFound();
      await securityEvent(context, input.workspace, 'webhook_deleted');
      return { ok: true };
    }),

    rotateSecret: base.webhooks.rotateSecret.handler(async ({ input, context }) => {
      const existing = await requireWebhook(context, input.workspace, input.id, 'own');
      const secret = generateWebhookSecret();
      await save(context, { ...existing, secret, updated_at: new Date() });
      await securityEvent(context, input.workspace, 'webhook_secret_rotated');
      return { secret };
    }),

    setPosition: base.webhooks.setPosition.handler(async ({ input, context }) => {
      const existing = await requireWebhook(context, input.workspace, input.id, 'own');
      const head = await context.db.events.headSequence(input.workspace);
      if (input.position !== 'head' && input.position > head) {
        throw badRequest(`The position cannot be after the latest one, ${head}`);
      }
      const position = input.position === 'head' ? head : input.position;
      const now = new Date();
      // A paused webhook stays paused; anything else starts over from the new position
      const moved = { ...existing, position, updated_at: now };
      return save(context, existing.status === 'paused' ? moved : freshStart(moved, now));
    }),

    test: base.webhooks.test.handler(async ({ input, context }) => {
      const webhook = await requireWebhook(context, input.workspace, input.id, 'own');
      const delivery = await pingWebhook(context.db, webhook, context.config.webhooks);
      return { ...delivery, created_at: delivery.created_at.toISOString() };
    }),

    deliveries: base.webhooks.deliveries.handler(async ({ input, context }) => {
      await requireWebhook(context, input.workspace, input.id, 'read');
      return (await context.db.webhooks.listDeliveries(input.id, input.limit)).map(delivery => ({
        id: delivery.id,
        kind: delivery.kind,
        first_sequence: delivery.first_sequence,
        last_sequence: delivery.last_sequence,
        event_count: delivery.event_count,
        attempt: delivery.attempt,
        status_code: delivery.status_code,
        error: delivery.error,
        succeeded: delivery.succeeded,
        duration_ms: delivery.duration_ms,
        created_at: delivery.created_at.toISOString()
      }));
    })
  }
});

export const createWebhooksHandler = (deps: AppDependencies) => {
  const resolveClientIp = createClientIpResolver(deps.config.trustedProxies);
  return createOrpcHandler(router, event => ({
    ...deps,
    event: event as AuthenticatedEvent,
    resolveClientIp
  }));
};

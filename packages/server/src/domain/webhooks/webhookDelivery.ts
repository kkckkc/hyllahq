import { randomUUID } from 'node:crypto';
import type { ChangeEvent, EventPage } from '@hyllahq/api-types/eventsContract';
import type { Webhook } from '@hyllahq/api-types/webhooksContract';
import { type Access, authorize } from '@hyllahq/api-types/permissions';
import type { WebhookConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { narrowToOwner } from '../apiTokens/apiTokens';
import { readEvents } from '../events/eventFeed';
import { scopeOf, toAccess } from '../workspace/access';
import type { WebhookDb, WebhookOutcome } from './db/webhooksDatabase';
import { sendWebhook } from './webhookSender';

/** A webhook reads records and configuration; its limits narrow it like those of a token. */
const WEBHOOK_CAPABILITIES = ['workspace.view', 'data.view'] as const;

/** The most change sets one delivery is made from, and about the most events it holds. */
export const MAX_CHANGE_SETS = 100;
export const MAX_EVENTS = 500;

/** Waits after the first, second, ... failed attempt; then the last one, over and over. */
const RETRY_DELAYS_MS = [10_000, 60_000, 300_000, 1_800_000, 7_200_000];

export const toApiWebhook = (webhook: WebhookDb): Webhook => ({
  id: webhook.id,
  workspace: webhook.workspace_id,
  owner: webhook.user_id,
  name: webhook.name,
  url: webhook.url,
  topics: webhook.topics,
  catalogs: webhook.catalogs,
  locales: webhook.locales,
  attribute_groups: webhook.attribute_groups,
  status: webhook.status,
  status_reason: webhook.status_reason,
  position: webhook.position,
  failure_count: webhook.failure_count,
  next_attempt_at: webhook.status === 'active' ? webhook.next_attempt_at.toISOString() : null,
  last_delivery_at: webhook.last_delivery_at?.toISOString() ?? null,
  last_error: webhook.last_error,
  created_at: webhook.created_at.toISOString(),
  updated_at: webhook.updated_at.toISOString()
});

/** The grant a webhook asks for: reading, within its limits. */
export const webhookGrant = (
  limits: Pick<WebhookDb, 'catalogs' | 'locales' | 'attribute_groups'>
) => ({
  capabilities: [...WEBHOOK_CAPABILITIES],
  ...scopeOf(limits)
});

/**
 * What the webhook may see now: its grant, narrowed to what its owner may do now. Null when the
 * owner is gone or deactivated.
 */
export const webhookAccess = async (
  db: DatabaseAdapter,
  webhook: WebhookDb
): Promise<Access | null> => {
  const owner = await db.auth.getUser(webhook.user_id);
  if (owner === null || !owner.is_active) return null;
  const owned = toAccess(owner, await db.workspaces.listUserGrants(owner.id, webhook.workspace_id));
  return narrowToOwner(webhookGrant(webhook), owned);
};

/** The delay before the next attempt after this many failures in a row, with some jitter. */
export const retryDelayMs = (failures: number, random = Math.random) => {
  const delay = RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1] ?? 0;
  return Math.round(delay * (0.9 + random() * 0.2));
};

/** The body of a delivery. */
export const deliveryBody = (
  webhook: Pick<WebhookDb, 'id' | 'workspace_id'>,
  deliveryId: string,
  content:
    | { type: 'events'; position: number; events: ChangeEvent[] }
    | { type: 'ping'; position: number }
) =>
  JSON.stringify({
    type: content.type,
    webhook_id: webhook.id,
    workspace: webhook.workspace_id,
    delivery_id: deliveryId,
    position: content.position,
    ...(content.type === 'events' ? { events: content.events } : {})
  });

/**
 * The next events to deliver: whole change sets after the position, as many as fit. One change
 * set is always taken, however many events it has, so a big one cannot hold up the webhook.
 */
const nextBatch = async (db: DatabaseAdapter, webhook: WebhookDb, access: Access) => {
  let limit = MAX_CHANGE_SETS;
  for (;;) {
    const page: EventPage = await readEvents(db, {
      workspace: webhook.workspace_id,
      access,
      after: webhook.position,
      limit,
      topics: webhook.topics
    });
    if (page.events.length <= MAX_EVENTS || limit === 1) return page;
    limit = Math.max(1, Math.floor(limit / 4));
  }
};

const settled = (webhook: WebhookDb): WebhookOutcome => ({
  status: webhook.status,
  status_reason: webhook.status_reason,
  position: webhook.position,
  failure_count: webhook.failure_count,
  failing_since: webhook.failing_since,
  next_attempt_at: webhook.next_attempt_at,
  last_delivery_at: webhook.last_delivery_at,
  last_error: webhook.last_error
});

export type DeliveryOptions = WebhookConfig & {
  now?: () => Date;
  random?: () => number;
};

/**
 * Takes one step for a webhook the caller holds the lease of: delivers the next events, or moves
 * past events that are not for it, or records a failure and when to try again. Returns the
 * outcome to settle the lease with; delivery attempts are stored as they happen.
 */
export const deliverNext = async (
  db: DatabaseAdapter,
  webhook: WebhookDb,
  options: DeliveryOptions
): Promise<WebhookOutcome> => {
  const now = options.now ?? (() => new Date());
  const outcome = settled(webhook);

  const access = await webhookAccess(db, webhook);
  if (access === null || !authorize(access, 'workspace.view')) {
    return {
      ...outcome,
      status: 'paused',
      status_reason:
        access === null
          ? 'The owner of the webhook is deactivated'
          : 'The owner of the webhook no longer has access to the workspace'
    };
  }

  const batch = await nextBatch(db, webhook, access);
  if (batch.events.length === 0) {
    // Nothing here is for this webhook; move on without a request
    return { ...outcome, position: batch.position, next_attempt_at: now() };
  }

  const deliveryId = randomUUID();
  const body = deliveryBody(webhook, deliveryId, {
    type: 'events',
    position: batch.position,
    events: batch.events
  });
  const result = await sendWebhook(
    { url: webhook.url, secret: webhook.secret, deliveryId, body },
    options
  );
  const finished = now();
  await db.webhooks.insertDelivery({
    id: deliveryId,
    webhook_id: webhook.id,
    kind: 'events',
    first_sequence: batch.events[0]!.sequence,
    last_sequence: batch.position,
    event_count: batch.events.length,
    attempt: webhook.failure_count + 1,
    status_code: result.statusCode,
    error: result.error,
    succeeded: result.succeeded,
    duration_ms: result.durationMs,
    created_at: finished
  });

  if (result.succeeded) {
    return {
      ...outcome,
      position: batch.position,
      failure_count: 0,
      failing_since: null,
      last_delivery_at: finished,
      last_error: null,
      next_attempt_at: finished
    };
  }
  const failures = webhook.failure_count + 1;
  const failingSince = webhook.failing_since ?? finished;
  const givenUp = finished.getTime() - failingSince.getTime() >= options.disableAfterMs;
  return {
    ...outcome,
    status: givenUp ? 'failing' : 'active',
    status_reason: givenUp
      ? `Deliveries have failed since ${failingSince.toISOString()}; resume the webhook to try again`
      : null,
    failure_count: failures,
    failing_since: failingSince,
    last_error: result.error,
    next_attempt_at: new Date(finished.getTime() + retryDelayMs(failures, options.random))
  };
};

/** Sends a signed ping now, records it, and reports how it went. */
export const pingWebhook = async (
  db: DatabaseAdapter,
  webhook: WebhookDb,
  options: WebhookConfig
) => {
  const deliveryId = randomUUID();
  const body = deliveryBody(webhook, deliveryId, {
    type: 'ping',
    position: webhook.position
  });
  const result = await sendWebhook(
    { url: webhook.url, secret: webhook.secret, deliveryId, body },
    options
  );
  const delivery = {
    id: deliveryId,
    webhook_id: webhook.id,
    kind: 'ping' as const,
    first_sequence: null,
    last_sequence: null,
    event_count: 0,
    attempt: 1,
    status_code: result.statusCode,
    error: result.error,
    succeeded: result.succeeded,
    duration_ms: result.durationMs,
    created_at: new Date()
  };
  await db.webhooks.insertDelivery(delivery);
  return delivery;
};

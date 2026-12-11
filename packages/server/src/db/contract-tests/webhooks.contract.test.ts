import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WebhookDb } from '../../domain/webhooks/db/webhooksDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const soon = new Date('2026-01-01T12:00:30.000Z');
const later = new Date('2026-01-01T12:05:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`webhooks (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let userId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      userId = randomUUID();
      await db.auth.createUser({
        id: userId,
        username: `user_${userId.slice(0, 8)}`,
        email: null,
        display_name: 'User',
        auth_provider: 'local',
        password_hash: null,
        is_active: true,
        is_admin: false,
        created_at: now,
        updated_at: now
      });
    });

    afterEach(() => dispose());

    const newWebhook = (overrides: Partial<WebhookDb> = {}): WebhookDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      user_id: userId,
      name: 'Shop',
      url: 'https://example.com/hook',
      secret: 'secret',
      topics: ['records', 'values'],
      catalogs: [],
      locales: ['sv-SE'],
      attribute_groups: [],
      status: 'active',
      status_reason: null,
      position: 0,
      failure_count: 0,
      failing_since: null,
      next_attempt_at: now,
      last_delivery_at: null,
      last_error: null,
      created_at: now,
      updated_at: now,
      ...overrides
    });

    it('creates, lists, updates and deletes webhooks', async () => {
      const webhook = newWebhook();
      await db.webhooks.createWebhook(webhook);
      await db.webhooks.createWebhook(newWebhook({ name: 'Another' }));
      expect(await db.webhooks.getWebhook('default', webhook.id)).toEqual(webhook);
      expect((await db.webhooks.listWebhooks('default')).map(item => item.name)).toEqual([
        'Another',
        'Shop'
      ]);
      expect(await db.webhooks.listWebhooks('default', randomUUID())).toEqual([]);

      const updated = {
        ...webhook,
        name: 'Store',
        topics: ['configuration' as const],
        position: 7
      };
      expect(await db.webhooks.updateWebhook(updated)).toBe(true);
      expect(await db.webhooks.getWebhook('default', webhook.id)).toEqual(updated);
      expect(await db.webhooks.deleteWebhook('default', webhook.id)).toBe(true);
      expect(await db.webhooks.getWebhook('default', webhook.id)).toBeNull();
    });

    it('leases due webhooks once, until the lease expires or is settled', async () => {
      const due = newWebhook();
      await db.webhooks.createWebhook(due);
      await db.webhooks.createWebhook(newWebhook({ next_attempt_at: later }));
      await db.webhooks.createWebhook(newWebhook({ status: 'paused' }));

      const claim = { now, leaseExpiresAt: soon, limit: 10 };
      const first = await db.webhooks.claimDue({ ...claim, leaseToken: 'a' });
      expect(first.map(webhook => webhook.id)).toEqual([due.id]);
      expect(await db.webhooks.claimDue({ ...claim, leaseToken: 'b' })).toEqual([]);

      // Another dispatcher takes over once the lease has expired
      const takeover = await db.webhooks.claimDue({
        leaseToken: 'b',
        now: soon,
        leaseExpiresAt: later,
        limit: 10
      });
      expect(takeover.map(webhook => webhook.id)).toEqual([due.id]);

      const outcome = {
        status: 'active' as const,
        status_reason: null,
        position: 5,
        failure_count: 0,
        failing_since: null,
        next_attempt_at: soon,
        last_delivery_at: soon,
        last_error: null
      };
      expect(await db.webhooks.settle(due.id, 'a', outcome)).toBe(false);
      expect(await db.webhooks.settle(due.id, 'b', outcome)).toBe(true);
      expect(await db.webhooks.getWebhook('default', due.id)).toMatchObject({
        position: 5
      });
    });

    it('drops the lease when the webhook is changed, so a delivery in flight cannot settle', async () => {
      const webhook = newWebhook();
      await db.webhooks.createWebhook(webhook);
      await db.webhooks.claimDue({
        leaseToken: 'a',
        now,
        leaseExpiresAt: later,
        limit: 1
      });
      await db.webhooks.updateWebhook({
        ...webhook,
        position: 0,
        status: 'paused'
      });
      expect(await db.webhooks.settle(webhook.id, 'a', { ...webhook, position: 9 })).toBe(false);
      expect(await db.webhooks.getWebhook('default', webhook.id)).toMatchObject({
        position: 0,
        status: 'paused'
      });
    });

    it('keeps deliveries, newest first, and deletes old ones', async () => {
      const webhook = newWebhook();
      await db.webhooks.createWebhook(webhook);
      const delivery = (created_at: Date, succeeded: boolean) => ({
        id: randomUUID(),
        webhook_id: webhook.id,
        kind: 'events' as const,
        first_sequence: 1,
        last_sequence: 2,
        event_count: 3,
        attempt: 1,
        status_code: succeeded ? 200 : 500,
        error: succeeded ? null : 'Server error',
        succeeded,
        duration_ms: 12,
        created_at
      });
      const old = delivery(now, false);
      const recent = delivery(later, true);
      await db.webhooks.insertDelivery(old);
      await db.webhooks.insertDelivery(recent);
      expect(await db.webhooks.listDeliveries(webhook.id, 10)).toEqual([recent, old]);
      expect(await db.webhooks.deleteDeliveriesBefore(soon)).toBe(1);
      expect(await db.webhooks.listDeliveries(webhook.id, 10)).toEqual([recent]);
    });
  });
}

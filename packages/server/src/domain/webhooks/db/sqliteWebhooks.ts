import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  WebhookClaim,
  WebhookDb,
  WebhookDeliveryDb,
  WebhookOutcome,
  WebhooksDatabase
} from './webhooksDatabase';

const date = (value: unknown) => (value == null ? null : new Date(value as string));
const iso = (value: Date | null) => value?.toISOString() ?? null;

const mapWebhook = (row: Record<string, unknown>): WebhookDb => {
  const {
    lease_token: _token,
    lease_expires_at: _expires,
    ...rest
  } = row as Record<string, unknown> & WebhookDb;
  return {
    ...rest,
    topics: JSON.parse(row['topics'] as string),
    catalogs: JSON.parse(row['catalogs'] as string),
    locales: JSON.parse(row['locales'] as string),
    attribute_groups: JSON.parse(row['attribute_groups'] as string),
    failing_since: date(row['failing_since']),
    next_attempt_at: new Date(row['next_attempt_at'] as string),
    last_delivery_at: date(row['last_delivery_at']),
    created_at: new Date(row['created_at'] as string),
    updated_at: new Date(row['updated_at'] as string)
  };
};

const mapDelivery = (row: Record<string, unknown>): WebhookDeliveryDb =>
  ({
    ...row,
    succeeded: row['succeeded'] === 1,
    created_at: new Date(row['created_at'] as string)
  }) as WebhookDeliveryDb;

const outcomeColumns = `status = ?, status_reason = ?, position = ?, failure_count = ?,
  failing_since = ?, next_attempt_at = ?, last_delivery_at = ?, last_error = ?`;

const outcomeParams = (outcome: WebhookOutcome) => [
  outcome.status,
  outcome.status_reason,
  outcome.position,
  outcome.failure_count,
  iso(outcome.failing_since),
  outcome.next_attempt_at.toISOString(),
  iso(outcome.last_delivery_at),
  outcome.last_error
];

export class SqliteWebhooksDatabase extends SqliteDatabaseBase implements WebhooksDatabase {
  async listWebhooks(workspaceId: string, userId?: string) {
    return userId === undefined
      ? this.all(
          'SELECT * FROM webhook WHERE workspace_id = ? ORDER BY name, id',
          [workspaceId],
          mapWebhook
        )
      : this.all(
          'SELECT * FROM webhook WHERE workspace_id = ? AND user_id = ? ORDER BY name, id',
          [workspaceId, userId],
          mapWebhook
        );
  }

  async getWebhook(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM webhook WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapWebhook
    );
  }

  async createWebhook(webhook: WebhookDb) {
    this.run(
      `INSERT INTO webhook (id, workspace_id, user_id, name, url, secret, topics, catalogs,
         locales, attribute_groups, status, status_reason, position, failure_count,
         failing_since, next_attempt_at, last_delivery_at, last_error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        webhook.id,
        webhook.workspace_id,
        webhook.user_id,
        webhook.name,
        webhook.url,
        webhook.secret,
        JSON.stringify(webhook.topics),
        JSON.stringify(webhook.catalogs),
        JSON.stringify(webhook.locales),
        JSON.stringify(webhook.attribute_groups),
        ...outcomeParams(webhook),
        webhook.created_at.toISOString(),
        webhook.updated_at.toISOString()
      ]
    );
  }

  async updateWebhook(webhook: WebhookDb) {
    return (
      this.run(
        `UPDATE webhook SET name = ?, url = ?, secret = ?, topics = ?, catalogs = ?, locales = ?,
           attribute_groups = ?, ${outcomeColumns}, updated_at = ?, lease_token = NULL,
           lease_expires_at = NULL
         WHERE workspace_id = ? AND id = ?`,
        [
          webhook.name,
          webhook.url,
          webhook.secret,
          JSON.stringify(webhook.topics),
          JSON.stringify(webhook.catalogs),
          JSON.stringify(webhook.locales),
          JSON.stringify(webhook.attribute_groups),
          ...outcomeParams(webhook),
          webhook.updated_at.toISOString(),
          webhook.workspace_id,
          webhook.id
        ]
      ).changes === 1
    );
  }

  async deleteWebhook(workspaceId: string, id: string) {
    return (
      this.run('DELETE FROM webhook WHERE workspace_id = ? AND id = ?', [workspaceId, id])
        .changes === 1
    );
  }

  async claimDue({ leaseToken, now, leaseExpiresAt, limit }: WebhookClaim) {
    return this.all(
      `UPDATE webhook SET lease_token = ?, lease_expires_at = ?
       WHERE id IN (
         SELECT id FROM webhook
         WHERE status = 'active' AND next_attempt_at <= ?
           AND (lease_expires_at IS NULL OR lease_expires_at <= ?)
         ORDER BY next_attempt_at, id
         LIMIT ?
       )
       RETURNING *`,
      [leaseToken, leaseExpiresAt.toISOString(), now.toISOString(), now.toISOString(), limit],
      mapWebhook
    );
  }

  async settle(id: string, leaseToken: string, outcome: WebhookOutcome) {
    return (
      this.run(
        `UPDATE webhook SET ${outcomeColumns}, lease_token = NULL, lease_expires_at = NULL
         WHERE id = ? AND lease_token = ?`,
        [...outcomeParams(outcome), id, leaseToken]
      ).changes === 1
    );
  }

  async insertDelivery(delivery: WebhookDeliveryDb) {
    this.run(
      `INSERT INTO webhook_delivery (id, webhook_id, kind, first_sequence, last_sequence,
         event_count, attempt, status_code, error, succeeded, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        delivery.id,
        delivery.webhook_id,
        delivery.kind,
        delivery.first_sequence,
        delivery.last_sequence,
        delivery.event_count,
        delivery.attempt,
        delivery.status_code,
        delivery.error,
        delivery.succeeded ? 1 : 0,
        delivery.duration_ms,
        delivery.created_at.toISOString()
      ]
    );
  }

  async listDeliveries(webhookId: string, limit: number) {
    return this.all(
      `SELECT * FROM webhook_delivery WHERE webhook_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      [webhookId, limit],
      mapDelivery
    );
  }

  async deleteDeliveriesBefore(before: Date) {
    return this.run('DELETE FROM webhook_delivery WHERE created_at < ?', [before.toISOString()])
      .changes;
  }
}

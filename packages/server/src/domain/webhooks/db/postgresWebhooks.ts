import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  WebhookClaim,
  WebhookDb,
  WebhookDeliveryDb,
  WebhookOutcome,
  WebhooksDatabase
} from './webhooksDatabase';

type WebhookRow = WebhookDb & {
  lease_token: unknown;
  lease_expires_at: unknown;
};

const mapWebhook = ({ lease_token: _token, lease_expires_at: _expires, ...rest }: WebhookRow) =>
  rest as WebhookDb;

export class PostgresWebhooksDatabase extends PostgresDatabaseBase implements WebhooksDatabase {
  private json(value: unknown) {
    return this.sql.json(value as postgres.JSONValue);
  }

  private outcome(outcome: WebhookOutcome) {
    return this.sql`
      status = ${outcome.status}, status_reason = ${outcome.status_reason},
      position = ${outcome.position}, failure_count = ${outcome.failure_count},
      failing_since = ${outcome.failing_since}, next_attempt_at = ${outcome.next_attempt_at},
      last_delivery_at = ${outcome.last_delivery_at}, last_error = ${outcome.last_error}
    `;
  }

  async listWebhooks(workspaceId: string, userId?: string) {
    const rows = await this.sql<WebhookRow[]>`
      SELECT * FROM webhook WHERE workspace_id = ${workspaceId}
      ${userId === undefined ? this.sql`` : this.sql`AND user_id = ${userId}`}
      ORDER BY name, id
    `.catch(normalizePostgresError);
    return rows.map(mapWebhook);
  }

  async getWebhook(workspaceId: string, id: string) {
    const rows = await this.sql<WebhookRow[]>`
      SELECT * FROM webhook WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? mapWebhook(rows[0]) : null;
  }

  async createWebhook(webhook: WebhookDb) {
    await this.sql`
      INSERT INTO webhook (id, workspace_id, user_id, name, url, secret, topics, catalogs,
        locales, attribute_groups, status, status_reason, position, failure_count,
        failing_since, next_attempt_at, last_delivery_at, last_error, created_at, updated_at)
      VALUES (${webhook.id}, ${webhook.workspace_id}, ${webhook.user_id}, ${webhook.name},
        ${webhook.url}, ${webhook.secret}, ${this.json(webhook.topics)},
        ${this.json(webhook.catalogs)}, ${this.json(webhook.locales)},
        ${this.json(webhook.attribute_groups)}, ${webhook.status}, ${webhook.status_reason},
        ${webhook.position}, ${webhook.failure_count}, ${webhook.failing_since},
        ${webhook.next_attempt_at}, ${webhook.last_delivery_at}, ${webhook.last_error},
        ${webhook.created_at}, ${webhook.updated_at})
    `.catch(normalizePostgresError);
  }

  async updateWebhook(webhook: WebhookDb) {
    const result = await this.sql`
      UPDATE webhook SET name = ${webhook.name}, url = ${webhook.url}, secret = ${webhook.secret},
        topics = ${this.json(webhook.topics)}, catalogs = ${this.json(webhook.catalogs)},
        locales = ${this.json(webhook.locales)},
        attribute_groups = ${this.json(webhook.attribute_groups)}, ${this.outcome(webhook)},
        updated_at = ${webhook.updated_at}, lease_token = NULL, lease_expires_at = NULL
      WHERE workspace_id = ${webhook.workspace_id} AND id = ${webhook.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteWebhook(workspaceId: string, id: string) {
    const result = await this.sql`
      DELETE FROM webhook WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async claimDue({ leaseToken, now, leaseExpiresAt, limit }: WebhookClaim) {
    const rows = await this.sql<WebhookRow[]>`
      UPDATE webhook SET lease_token = ${leaseToken}, lease_expires_at = ${leaseExpiresAt}
      WHERE id IN (
        SELECT id FROM webhook
        WHERE status = 'active' AND next_attempt_at <= ${now}
          AND (lease_expires_at IS NULL OR lease_expires_at <= ${now})
        ORDER BY next_attempt_at, id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING *
    `.catch(normalizePostgresError);
    return rows.map(mapWebhook);
  }

  async settle(id: string, leaseToken: string, outcome: WebhookOutcome) {
    const result = await this.sql`
      UPDATE webhook SET ${this.outcome(outcome)}, lease_token = NULL, lease_expires_at = NULL
      WHERE id = ${id} AND lease_token = ${leaseToken}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async insertDelivery(delivery: WebhookDeliveryDb) {
    await this.sql`INSERT INTO webhook_delivery ${this.sql(delivery)}`.catch(
      normalizePostgresError
    );
  }

  async listDeliveries(webhookId: string, limit: number) {
    return await this.sql<WebhookDeliveryDb[]>`
      SELECT * FROM webhook_delivery WHERE webhook_id = ${webhookId}
      ORDER BY created_at DESC, id DESC LIMIT ${limit}
    `.catch(normalizePostgresError);
  }

  async deleteDeliveriesBefore(before: Date) {
    const result = await this.sql`
      DELETE FROM webhook_delivery WHERE created_at < ${before}
    `.catch(normalizePostgresError);
    return result.count;
  }
}

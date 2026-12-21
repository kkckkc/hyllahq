import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  NotificationDb,
  NotificationPreferenceDb,
  NotificationsDatabase
} from './notificationsDatabase';

const mapNotification = (row: NotificationDb): NotificationDb => ({
  ...row,
  params: typeof row.params === 'string' ? JSON.parse(row.params) : row.params
});

export class PostgresNotificationsDatabase
  extends PostgresDatabaseBase
  implements NotificationsDatabase
{
  async createNotification(notification: NotificationDb) {
    const result = await this.sql`
      INSERT INTO notification ${this.sql({
        ...notification,
        params: notification.params === null ? null : JSON.stringify(notification.params),
        in_app: notification.in_app ?? true,
        digest_pending: notification.digest_pending ?? false
      })}
      ON CONFLICT (user_id, dedupe_key) DO NOTHING
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async getNotification(id: string) {
    const rows = await this.sql<NotificationDb[]>`
      SELECT * FROM notification WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? mapNotification(rows[0]) : null;
  }

  async listNotifications(
    workspaceId: string,
    userId: string,
    options: { unreadOnly: boolean; limit: number; offset: number; selected?: string }
  ) {
    const counts = await this.sql<{ total: number; unread: number }[]>`
      SELECT COUNT(*)::int AS total, (COUNT(*) FILTER (WHERE read_at IS NULL))::int AS unread
      FROM notification WHERE workspace_id = ${workspaceId} AND user_id = ${userId} AND in_app
    `.catch(normalizePostgresError);
    const items = await this.sql<NotificationDb[]>`
      SELECT * FROM notification WHERE workspace_id = ${workspaceId} AND user_id = ${userId}
        AND (id = ${options.selected ?? null}
          OR (in_app ${options.unreadOnly ? this.sql`AND read_at IS NULL` : this.sql``}))
      ORDER BY created_at DESC, id LIMIT ${options.limit} OFFSET ${options.offset}
    `.catch(normalizePostgresError);
    const { total, unread } = counts[0]!;
    return {
      items: items.map(mapNotification),
      total: options.unreadOnly ? unread : total,
      unread
    };
  }

  async markRead(
    workspaceId: string,
    userId: string,
    ids: readonly string[] | undefined,
    at: Date
  ) {
    if (ids?.length === 0) return 0;
    const result = await this.sql`
      UPDATE notification SET read_at = ${at}
      WHERE workspace_id = ${workspaceId} AND user_id = ${userId} AND read_at IS NULL
        ${ids === undefined ? this.sql`` : this.sql`AND id = ANY (${[...ids]}::text[])`}
    `.catch(normalizePostgresError);
    return result.count;
  }

  async listDigestRecipients() {
    const rows = await this.sql<{ workspace_id: string; user_id: string }[]>`
      SELECT DISTINCT workspace_id, user_id FROM notification WHERE digest_pending
      ORDER BY workspace_id, user_id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listDigestNotifications(workspaceId: string, userId: string) {
    const rows = await this.sql<NotificationDb[]>`
      SELECT * FROM notification
      WHERE workspace_id = ${workspaceId} AND user_id = ${userId} AND digest_pending
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return rows.map(mapNotification);
  }

  async clearDigest(ids: readonly string[]) {
    if (ids.length === 0) return;
    await this.sql`
      UPDATE notification SET digest_pending = FALSE WHERE id = ANY (${[...ids]}::text[])
    `.catch(normalizePostgresError);
  }

  async listPreferences(workspaceId: string, userId: string) {
    const rows = await this.sql<NotificationPreferenceDb[]>`
      SELECT event, channel, enabled FROM notification_preference
      WHERE workspace_id = ${workspaceId} AND user_id = ${userId}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async setPreferences(
    workspaceId: string,
    userId: string,
    preferences: readonly NotificationPreferenceDb[]
  ) {
    for (const { event, channel, enabled } of preferences) {
      await this.sql`
        INSERT INTO notification_preference (workspace_id, user_id, event, channel, enabled)
        VALUES (${workspaceId}, ${userId}, ${event}, ${channel}, ${enabled})
        ON CONFLICT (workspace_id, user_id, event, channel) DO UPDATE SET enabled = excluded.enabled
      `.catch(normalizePostgresError);
    }
  }
}

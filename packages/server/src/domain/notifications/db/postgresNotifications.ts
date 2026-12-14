import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { NotificationDb, NotificationsDatabase } from './notificationsDatabase';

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
        params: notification.params === null ? null : JSON.stringify(notification.params)
      })}
      ON CONFLICT (user_id, dedupe_key) DO NOTHING
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async listNotifications(
    workspaceId: string,
    userId: string,
    options: { unreadOnly: boolean; limit: number; offset: number }
  ) {
    const counts = await this.sql<{ total: number; unread: number }[]>`
      SELECT COUNT(*)::int AS total, (COUNT(*) FILTER (WHERE read_at IS NULL))::int AS unread
      FROM notification WHERE workspace_id = ${workspaceId} AND user_id = ${userId}
    `.catch(normalizePostgresError);
    const items = await this.sql<NotificationDb[]>`
      SELECT * FROM notification WHERE workspace_id = ${workspaceId} AND user_id = ${userId}
        ${options.unreadOnly ? this.sql`AND read_at IS NULL` : this.sql``}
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
}

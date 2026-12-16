import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { NotificationDb, NotificationsDatabase } from './notificationsDatabase';

const mapNotification = (row: Record<string, unknown>): NotificationDb => ({
  ...(row as unknown as NotificationDb),
  params: row['params'] === null ? null : JSON.parse(row['params'] as string),
  read_at: row['read_at'] === null ? null : new Date(row['read_at'] as string),
  created_at: new Date(row['created_at'] as string)
});

export class SqliteNotificationsDatabase
  extends SqliteDatabaseBase
  implements NotificationsDatabase
{
  async createNotification(notification: NotificationDb) {
    return (
      this.run(
        `INSERT INTO notification (id, workspace_id, user_id, kind, asset_id,
           change_request_id, view_id, job_run_id, title, body, params, dedupe_key, read_at, created_at, release_channel, release_id,
           comment_thread_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, dedupe_key) DO NOTHING`,
        [
          notification.id,
          notification.workspace_id,
          notification.user_id,
          notification.kind,
          notification.asset_id,
          notification.change_request_id,
          notification.view_id,
          notification.job_run_id,
          notification.title,
          notification.body,
          notification.params === null ? null : JSON.stringify(notification.params),
          notification.dedupe_key,
          notification.read_at?.toISOString() ?? null,
          notification.created_at.toISOString(),
          notification.release_channel ?? null,
          notification.release_id ?? null,
          notification.comment_thread_id ?? null
        ]
      ).changes === 1
    );
  }

  async listNotifications(
    workspaceId: string,
    userId: string,
    options: { unreadOnly: boolean; limit: number; offset: number }
  ) {
    const unread = this.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM notification
       WHERE workspace_id = ? AND user_id = ? AND read_at IS NULL`,
      [workspaceId, userId]
    )!.n;
    const total = options.unreadOnly
      ? unread
      : this.get<{ n: number }>(
          'SELECT COUNT(*) AS n FROM notification WHERE workspace_id = ? AND user_id = ?',
          [workspaceId, userId]
        )!.n;
    const items = this.all(
      `SELECT * FROM notification WHERE workspace_id = ? AND user_id = ?
         ${options.unreadOnly ? 'AND read_at IS NULL' : ''}
       ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
      [workspaceId, userId, options.limit, options.offset],
      mapNotification
    );
    return { items, total, unread };
  }

  async markRead(
    workspaceId: string,
    userId: string,
    ids: readonly string[] | undefined,
    at: Date
  ) {
    if (ids?.length === 0) return 0;
    return this.run(
      `UPDATE notification SET read_at = ?
       WHERE workspace_id = ? AND user_id = ? AND read_at IS NULL
         ${ids === undefined ? '' : `AND id IN (${ids.map(() => '?').join(', ')})`}`,
      [at.toISOString(), workspaceId, userId, ...(ids ?? [])]
    ).changes;
  }
}

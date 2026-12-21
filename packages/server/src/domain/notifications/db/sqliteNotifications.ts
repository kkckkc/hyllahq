import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  NotificationDb,
  NotificationPreferenceDb,
  NotificationsDatabase
} from './notificationsDatabase';

const mapNotification = (row: Record<string, unknown>): NotificationDb => ({
  ...(row as unknown as NotificationDb),
  params: row['params'] === null ? null : JSON.parse(row['params'] as string),
  read_at: row['read_at'] === null ? null : new Date(row['read_at'] as string),
  created_at: new Date(row['created_at'] as string),
  in_app: row['in_app'] === 1,
  digest_pending: row['digest_pending'] === 1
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
           comment_thread_id, in_app, entity_id, digest_pending)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          notification.comment_thread_id ?? null,
          (notification.in_app ?? true) ? 1 : 0,
          notification.entity_id ?? null,
          (notification.digest_pending ?? false) ? 1 : 0
        ]
      ).changes === 1
    );
  }

  async getNotification(id: string) {
    return this.get('SELECT * FROM notification WHERE id = ?', [id], mapNotification) ?? null;
  }

  async listNotifications(
    workspaceId: string,
    userId: string,
    options: { unreadOnly: boolean; limit: number; offset: number; selected?: string }
  ) {
    const counts = this.get<{ total: number; unread: number }>(
      `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE read_at IS NULL) AS unread
       FROM notification WHERE workspace_id = ? AND user_id = ? AND in_app = 1`,
      [workspaceId, userId]
    )!;
    const items = this.all(
      `SELECT * FROM notification WHERE workspace_id = ? AND user_id = ?
         AND (id = ? OR (in_app = 1 ${options.unreadOnly ? 'AND read_at IS NULL' : ''}))
       ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
      [workspaceId, userId, options.selected ?? null, options.limit, options.offset],
      mapNotification
    );
    const { total, unread } = counts;
    return { items, total: options.unreadOnly ? unread : total, unread };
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

  async listDigestRecipients() {
    return this.all(
      `SELECT DISTINCT workspace_id, user_id FROM notification WHERE digest_pending = 1
       ORDER BY workspace_id, user_id`,
      [],
      row => ({ workspace_id: row['workspace_id'] as string, user_id: row['user_id'] as string })
    );
  }

  async listDigestNotifications(workspaceId: string, userId: string) {
    return this.all(
      `SELECT * FROM notification WHERE workspace_id = ? AND user_id = ? AND digest_pending = 1
       ORDER BY created_at, id`,
      [workspaceId, userId],
      mapNotification
    );
  }

  async clearDigest(ids: readonly string[]) {
    if (ids.length === 0) return;
    this.run(
      `UPDATE notification SET digest_pending = 0 WHERE id IN (${ids.map(() => '?').join(', ')})`,
      [...ids]
    );
  }

  async listPreferences(workspaceId: string, userId: string) {
    return this.all<NotificationPreferenceDb>(
      `SELECT event, channel, enabled FROM notification_preference
       WHERE workspace_id = ? AND user_id = ?`,
      [workspaceId, userId],
      row => ({
        event: row['event'] as NotificationPreferenceDb['event'],
        channel: row['channel'] as string,
        enabled: row['enabled'] === 1
      })
    );
  }

  async setPreferences(
    workspaceId: string,
    userId: string,
    preferences: readonly NotificationPreferenceDb[]
  ) {
    for (const { event, channel, enabled } of preferences) {
      this.run(
        `INSERT INTO notification_preference (workspace_id, user_id, event, channel, enabled)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (workspace_id, user_id, event, channel) DO UPDATE SET enabled = excluded.enabled`,
        [workspaceId, userId, event, channel, enabled ? 1 : 0]
      );
    }
  }
}

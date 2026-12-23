import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  CommentDb,
  CommentNotificationLevel,
  CommentsDatabase,
  CommentThreadDb,
  ThreadFollowerDb
} from './commentsDatabase';

const mapThread = (row: Record<string, unknown>): CommentThreadDb => ({
  ...(row as unknown as CommentThreadDb),
  value_snapshot:
    row['value_snapshot'] === null ? null : JSON.parse(row['value_snapshot'] as string),
  resolved_at: row['resolved_at'] === null ? null : new Date(row['resolved_at'] as string),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapComment = (row: Record<string, unknown>): CommentDb => ({
  ...(row as unknown as CommentDb),
  mentions: JSON.parse(row['mentions'] as string),
  created_at: new Date(row['created_at'] as string)
});

export class SqliteCommentsDatabase extends SqliteDatabaseBase implements CommentsDatabase {
  async insertThread(thread: CommentThreadDb) {
    this.run(
      `INSERT INTO comment_thread (id, workspace_id, entity_id, attribute_id, locale, catalog, channel,
         created_by, value_snapshot, value_version, resolved_by, resolved_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        thread.id,
        thread.workspace_id,
        thread.entity_id,
        thread.attribute_id,
        thread.locale,
        thread.catalog,
        thread.channel,
        thread.created_by,
        thread.value_snapshot === null ? null : JSON.stringify(thread.value_snapshot),
        thread.value_version,
        thread.resolved_by,
        thread.resolved_at?.toISOString() ?? null,
        thread.created_at.toISOString(),
        thread.updated_at.toISOString()
      ]
    );
  }

  async updateThread(thread: CommentThreadDb) {
    this.run(
      `UPDATE comment_thread SET resolved_by = ?, resolved_at = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        thread.resolved_by,
        thread.resolved_at?.toISOString() ?? null,
        thread.updated_at.toISOString(),
        thread.workspace_id,
        thread.id
      ]
    );
  }

  async getThread(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM comment_thread WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapThread
    );
  }

  async listThreads(workspaceId: string, entityId: string) {
    return this.all(
      `SELECT * FROM comment_thread WHERE workspace_id = ? AND entity_id = ?
       ORDER BY created_at, id`,
      [workspaceId, entityId],
      mapThread
    );
  }

  async listThreadsForEntities(workspaceId: string, entityIds: readonly string[]) {
    if (entityIds.length === 0) return [];
    return this.all(
      `SELECT * FROM comment_thread
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?))
       ORDER BY created_at, id`,
      [workspaceId, JSON.stringify(entityIds)],
      mapThread
    );
  }

  async insertComment(comment: CommentDb) {
    this.run(
      `INSERT INTO comment (id, thread_id, author, body, mentions, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        comment.id,
        comment.thread_id,
        comment.author,
        comment.body,
        JSON.stringify(comment.mentions),
        comment.created_at.toISOString()
      ]
    );
  }

  async listComments(threadIds: readonly string[]) {
    if (threadIds.length === 0) return [];
    return this.all(
      `SELECT * FROM comment WHERE thread_id IN (SELECT value FROM json_each(?))
       ORDER BY created_at, id`,
      [JSON.stringify(threadIds)],
      mapComment
    );
  }

  async moveThreads(workspaceId: string, fromEntityId: string, toEntityId: string) {
    this.run('UPDATE comment_thread SET entity_id = ? WHERE workspace_id = ? AND entity_id = ?', [
      toEntityId,
      workspaceId,
      fromEntityId
    ]);
  }

  async listFollowers(threadIds: readonly string[]) {
    if (threadIds.length === 0) return [];
    return this.all(
      `SELECT thread_id, user_id, following FROM comment_thread_follower
       WHERE thread_id IN (SELECT value FROM json_each(?)) ORDER BY created_at, user_id`,
      [JSON.stringify(threadIds)],
      (row): ThreadFollowerDb => ({
        thread_id: row['thread_id'] as string,
        user_id: row['user_id'] as string,
        following: row['following'] === 1
      })
    );
  }

  async setFollowing(
    threadId: string,
    userId: string,
    following: boolean,
    at: Date,
    onlyNew: boolean
  ) {
    this.run(
      `INSERT INTO comment_thread_follower (thread_id, user_id, following, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (thread_id, user_id) DO ${onlyNew ? 'NOTHING' : 'UPDATE SET following = excluded.following'}`,
      [threadId, userId, following ? 1 : 0, at.toISOString()]
    );
  }

  async listNotificationLevels(workspaceId: string, entityId: string) {
    const rows = this.all(
      `SELECT user_id, level FROM comment_notification_setting
       WHERE workspace_id = ? AND entity_id = ?`,
      [workspaceId, entityId],
      row => [row['user_id'] as string, row['level'] as CommentNotificationLevel] as const
    );
    return new Map(rows);
  }

  async setNotificationLevel(
    workspaceId: string,
    entityId: string,
    userId: string,
    level: CommentNotificationLevel
  ) {
    this.run(
      `INSERT INTO comment_notification_setting (workspace_id, entity_id, user_id, level)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (workspace_id, entity_id, user_id) DO UPDATE SET level = excluded.level`,
      [workspaceId, entityId, userId, level]
    );
  }
}

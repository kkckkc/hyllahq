import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  CommentDb,
  CommentNotificationLevel,
  CommentsDatabase,
  CommentThreadDb,
  ThreadFollowerDb
} from './commentsDatabase';

type CommentRow = Omit<CommentDb, 'mentions'> & { mentions: string };

type ThreadRow = Omit<CommentThreadDb, 'value_snapshot'> & { value_snapshot: string | null };

const mapThread = (row: ThreadRow): CommentThreadDb => ({
  ...row,
  value_snapshot: row.value_snapshot === null ? null : JSON.parse(row.value_snapshot)
});

const mapComment = (row: CommentRow): CommentDb => ({
  ...row,
  mentions: JSON.parse(row.mentions)
});

export class PostgresCommentsDatabase extends PostgresDatabaseBase implements CommentsDatabase {
  async insertThread(thread: CommentThreadDb) {
    await this.sql`
      INSERT INTO comment_thread ${this.sql({
        ...thread,
        value_snapshot:
          thread.value_snapshot === null ? null : JSON.stringify(thread.value_snapshot)
      })}
    `.catch(normalizePostgresError);
  }

  async updateThread(thread: CommentThreadDb) {
    await this.sql`
      UPDATE comment_thread SET resolved_by = ${thread.resolved_by},
        resolved_at = ${thread.resolved_at}, updated_at = ${thread.updated_at}
      WHERE workspace_id = ${thread.workspace_id} AND id = ${thread.id}
    `.catch(normalizePostgresError);
  }

  async getThread(workspaceId: string, id: string) {
    const rows = await this.sql<ThreadRow[]>`
      SELECT * FROM comment_thread WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? mapThread(rows[0]) : null;
  }

  async listThreads(workspaceId: string, entityId: string) {
    const rows = await this.sql<ThreadRow[]>`
      SELECT * FROM comment_thread
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return rows.map(mapThread);
  }

  async listThreadsForEntities(workspaceId: string, entityIds: readonly string[]) {
    if (entityIds.length === 0) return [];
    const rows = await this.sql<ThreadRow[]>`
      SELECT * FROM comment_thread
      WHERE workspace_id = ${workspaceId} AND entity_id = ANY(${[...entityIds]})
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return rows.map(mapThread);
  }

  async insertComment(comment: CommentDb) {
    await this.sql`
      INSERT INTO comment ${this.sql({ ...comment, mentions: JSON.stringify(comment.mentions) })}
    `.catch(normalizePostgresError);
  }

  async listComments(threadIds: readonly string[]) {
    if (threadIds.length === 0) return [];
    const rows = await this.sql<CommentRow[]>`
      SELECT * FROM comment WHERE thread_id = ANY (${[...threadIds]}::text[])
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return rows.map(mapComment);
  }

  async moveThreads(workspaceId: string, fromEntityId: string, toEntityId: string) {
    await this.sql`
      UPDATE comment_thread SET entity_id = ${toEntityId}
      WHERE workspace_id = ${workspaceId} AND entity_id = ${fromEntityId}
    `.catch(normalizePostgresError);
  }

  async listFollowers(threadIds: readonly string[]) {
    if (threadIds.length === 0) return [];
    return this.sql<ThreadFollowerDb[]>`
      SELECT thread_id, user_id, following FROM comment_thread_follower
      WHERE thread_id = ANY (${[...threadIds]}::text[]) ORDER BY created_at, user_id
    `.catch(normalizePostgresError);
  }

  async setFollowing(
    threadId: string,
    userId: string,
    following: boolean,
    at: Date,
    onlyNew: boolean
  ) {
    await this.sql`
      INSERT INTO comment_thread_follower (thread_id, user_id, following, created_at)
      VALUES (${threadId}, ${userId}, ${following}, ${at})
      ON CONFLICT (thread_id, user_id) DO ${
        onlyNew ? this.sql`NOTHING` : this.sql`UPDATE SET following = EXCLUDED.following`
      }
    `.catch(normalizePostgresError);
  }

  async listNotificationLevels(workspaceId: string, entityId: string) {
    const rows = await this.sql<{ user_id: string; level: CommentNotificationLevel }[]>`
      SELECT user_id, level FROM comment_notification_setting
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
    return new Map(rows.map(row => [row.user_id, row.level]));
  }

  async setNotificationLevel(
    workspaceId: string,
    entityId: string,
    userId: string,
    level: CommentNotificationLevel
  ) {
    await this.sql`
      INSERT INTO comment_notification_setting (workspace_id, entity_id, user_id, level)
      VALUES (${workspaceId}, ${entityId}, ${userId}, ${level})
      ON CONFLICT (workspace_id, entity_id, user_id) DO UPDATE SET level = EXCLUDED.level
    `.catch(normalizePostgresError);
  }
}

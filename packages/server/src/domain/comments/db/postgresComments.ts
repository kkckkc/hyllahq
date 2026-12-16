import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { CommentDb, CommentsDatabase, CommentThreadDb } from './commentsDatabase';

type CommentRow = Omit<CommentDb, 'mentions'> & { mentions: string };

const mapComment = (row: CommentRow): CommentDb => ({
  ...row,
  mentions: JSON.parse(row.mentions)
});

export class PostgresCommentsDatabase extends PostgresDatabaseBase implements CommentsDatabase {
  async insertThread(thread: CommentThreadDb) {
    await this.sql`
      INSERT INTO comment_thread ${this.sql(thread)}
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
    const rows = await this.sql<CommentThreadDb[]>`
      SELECT * FROM comment_thread WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listThreads(workspaceId: string, entityId: string) {
    return [
      ...(await this.sql<CommentThreadDb[]>`
        SELECT * FROM comment_thread
        WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
        ORDER BY created_at, id
      `.catch(normalizePostgresError))
    ];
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
}

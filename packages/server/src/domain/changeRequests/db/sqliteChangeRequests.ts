import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  ChangeRequestDb,
  ChangeRequestFilter,
  ChangeRequestItemDb,
  ChangeRequestsDatabase
} from './changeRequestsDatabase';

const date = (value: unknown) => (value == null ? null : new Date(value as string));

const mapRequest = (row: Record<string, unknown>): ChangeRequestDb => ({
  ...(row as ChangeRequestDb),
  submitted_at: date(row['submitted_at']),
  decided_at: date(row['decided_at']),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapItem = (row: Record<string, unknown>): ChangeRequestItemDb => ({
  ...(row as ChangeRequestItemDb),
  value: JSON.parse(row['value'] as string),
  base_value: JSON.parse(row['base_value'] as string)
});

export class SqliteChangeRequestsDatabase
  extends SqliteDatabaseBase
  implements ChangeRequestsDatabase
{
  private insertItems(requestId: string, items: ChangeRequestItemDb[]) {
    for (const item of items) {
      this.run(
        `INSERT INTO change_request_item (request_id, attribute_id, locale, channel, value,
           base_value)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          requestId,
          item.attribute_id,
          item.locale,
          item.channel,
          JSON.stringify(item.value ?? null),
          JSON.stringify(item.base_value ?? null)
        ]
      );
    }
  }

  async insertRequest(request: ChangeRequestDb, items: ChangeRequestItemDb[]) {
    this.run(
      `INSERT INTO change_request (id, workspace_id, entity_id, title, status, author,
         submitted_at, decided_by, decision_token, decided_at, decision_comment, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        request.id,
        request.workspace_id,
        request.entity_id,
        request.title,
        request.status,
        request.author,
        request.submitted_at?.toISOString() ?? null,
        request.decided_by,
        request.decision_token,
        request.decided_at?.toISOString() ?? null,
        request.decision_comment,
        request.created_at.toISOString(),
        request.updated_at.toISOString()
      ]
    );
    this.insertItems(request.id, items);
  }

  async getRequest(workspaceId: string, id: string) {
    return (
      this.get(
        'SELECT * FROM change_request WHERE workspace_id = ? AND id = ?',
        [workspaceId, id],
        mapRequest
      ) ?? null
    );
  }

  async listItems(requestId: string) {
    return this.all(
      `SELECT * FROM change_request_item WHERE request_id = ?
       ORDER BY attribute_id, locale, channel`,
      [requestId],
      mapItem
    );
  }

  async listRequests(workspaceId: string, filter: ChangeRequestFilter) {
    const where = ['workspace_id = ?', "(status <> 'draft' OR author = ?)"];
    const params: unknown[] = [workspaceId, filter.viewer];
    if (filter.status !== undefined) {
      where.push('status = ?');
      params.push(filter.status);
    }
    if (filter.entity_id !== undefined) {
      where.push('entity_id = ?');
      params.push(filter.entity_id);
    }
    if (filter.author !== undefined) {
      where.push('author = ?');
      params.push(filter.author);
    }
    return this.all(
      `SELECT * FROM change_request WHERE ${where.join(' AND ')}
       ORDER BY updated_at DESC, id`,
      params,
      mapRequest
    );
  }

  async updateRequest(request: ChangeRequestDb, previousStatus: ChangeRequestDb['status']) {
    const result = this.run(
      `UPDATE change_request SET title = ?, status = ?, submitted_at = ?, decided_by = ?,
         decision_token = ?, decided_at = ?, decision_comment = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ? AND status = ?`,
      [
        request.title,
        request.status,
        request.submitted_at?.toISOString() ?? null,
        request.decided_by,
        request.decision_token,
        request.decided_at?.toISOString() ?? null,
        request.decision_comment,
        request.updated_at.toISOString(),
        request.workspace_id,
        request.id,
        previousStatus
      ]
    );
    return result.changes === 1;
  }

  async moveToEntity(workspaceId: string, from: string, to: string) {
    this.run('UPDATE change_request SET entity_id = ? WHERE workspace_id = ? AND entity_id = ?', [
      to,
      workspaceId,
      from
    ]);
  }

  async replaceItems(requestId: string, items: ChangeRequestItemDb[]) {
    this.run('DELETE FROM change_request_item WHERE request_id = ?', [requestId]);
    this.insertItems(requestId, items);
  }
}

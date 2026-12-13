import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  ExternalIdentifierDb,
  ExternalIdentifiersDatabase
} from './externalIdentifiersDatabase';

const map = (row: Record<string, unknown>): ExternalIdentifierDb => ({
  ...(row as ExternalIdentifierDb),
  created_at: new Date(row['created_at'] as string)
});

export class SqliteExternalIdentifiersDatabase
  extends SqliteDatabaseBase
  implements ExternalIdentifiersDatabase
{
  async listForEntity(workspaceId: string, entityId: string) {
    return this.all(
      // `+` keeps SQLite from reading every identifier in the primary key's order to avoid a sort
      `SELECT * FROM external_identifier WHERE workspace_id = ? AND entity_id = ?
       ORDER BY +system, +id`,
      [workspaceId, entityId],
      map
    );
  }

  async listForEntities(workspaceId: string, entityIds: readonly string[]) {
    return this.all(
      `SELECT * FROM external_identifier
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?))
       ORDER BY entity_id, system, id`,
      [workspaceId, JSON.stringify(entityIds)],
      map
    );
  }

  async add(identifier: ExternalIdentifierDb) {
    this.run(
      `INSERT INTO external_identifier (workspace_id, system, id, entity_id, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [
        identifier.workspace_id,
        identifier.system,
        identifier.id,
        identifier.entity_id,
        identifier.created_at.toISOString()
      ]
    );
  }

  async remove(workspaceId: string, entityId: string, system: string, id: string) {
    const result = this.run(
      `DELETE FROM external_identifier
       WHERE workspace_id = ? AND entity_id = ? AND system = ? AND id = ?`,
      [workspaceId, entityId, system, id]
    );
    return result.changes > 0;
  }

  async findEntityId(workspaceId: string, system: string, id: string) {
    return this.get(
      'SELECT entity_id FROM external_identifier WHERE workspace_id = ? AND system = ? AND id = ?',
      [workspaceId, system, id],
      row => row['entity_id'] as string
    );
  }
}

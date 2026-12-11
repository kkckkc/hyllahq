import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  ExternalIdentifierDb,
  ExternalIdentifiersDatabase
} from './externalIdentifiersDatabase';

export class PostgresExternalIdentifiersDatabase
  extends PostgresDatabaseBase
  implements ExternalIdentifiersDatabase
{
  async listForEntity(workspaceId: string, entityId: string) {
    return await this.sql<ExternalIdentifierDb[]>`
      SELECT * FROM external_identifier
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
      ORDER BY system, id
    `.catch(normalizePostgresError);
  }

  async listForEntities(workspaceId: string, entityIds: readonly string[]) {
    return await this.sql<ExternalIdentifierDb[]>`
      SELECT * FROM external_identifier
      WHERE workspace_id = ${workspaceId} AND entity_id = ANY(${[...entityIds]}::text[])
      ORDER BY entity_id, system, id
    `.catch(normalizePostgresError);
  }

  async add(identifier: ExternalIdentifierDb) {
    await this.sql`INSERT INTO external_identifier ${this.sql(identifier)}`.catch(
      normalizePostgresError
    );
  }

  async remove(workspaceId: string, entityId: string, system: string, id: string) {
    const rows = await this.sql`
      DELETE FROM external_identifier
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
        AND system = ${system} AND id = ${id}
      RETURNING id
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async findEntityId(workspaceId: string, system: string, id: string) {
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT entity_id FROM external_identifier
      WHERE workspace_id = ${workspaceId} AND system = ${system} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0]?.entity_id ?? null;
  }
}

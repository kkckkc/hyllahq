import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { ChannelsDatabase } from './channelsDatabase';

export class PostgresChannelsDatabase extends PostgresDatabaseBase implements ChannelsDatabase {
  async listNarrowedWorkspaceIds() {
    const rows = await this.sql<{ workspace_id: string }[]>`
      SELECT DISTINCT workspace_id FROM channel WHERE criteria IS NOT NULL
    `.catch(normalizePostgresError);
    return rows.map(row => row.workspace_id);
  }

  async listProducts(workspaceId: string, channel: string) {
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT entity_id FROM channel_product
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channel} ORDER BY entity_id
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  async addProducts(workspaceId: string, channel: string, ids: readonly string[]) {
    await this.sql`
      INSERT INTO channel_product (workspace_id, channel_code, entity_id)
      SELECT ${workspaceId}, ${channel}, id FROM unnest(${[...ids]}::text[]) AS given(id)
      ON CONFLICT DO NOTHING
    `.catch(normalizePostgresError);
  }

  async removeProducts(workspaceId: string, channel: string, ids: readonly string[]) {
    await this.sql`
      DELETE FROM channel_product WHERE workspace_id = ${workspaceId} AND channel_code = ${channel}
        AND entity_id = ANY(${[...ids]}::text[])
    `.catch(normalizePostgresError);
  }

  async leftOut(workspaceId: string, channel: string, ids: readonly string[]) {
    // Goes up from the records, as they are few
    const rows = await this.sql<{ id: string }[]>`
      WITH RECURSIVE up(record_id, id, parent_id, entity_type_id) AS (
        SELECT id, id, parent_id, entity_type_id FROM entity
          WHERE workspace_id = ${workspaceId} AND id = ANY(${[...ids]}::text[])
        UNION ALL SELECT u.record_id, p.id, p.parent_id, p.entity_type_id FROM up u
          JOIN entity p ON p.workspace_id = ${workspaceId} AND p.id = u.parent_id)
      SELECT u.record_id AS id FROM up u
      JOIN channel h ON h.workspace_id = ${workspaceId} AND h.code = ${channel}
        AND h.criteria IS NOT NULL
      WHERE u.parent_id IS NULL
        AND u.entity_type_id IN (
          SELECT t.criterion ->> 'entity_type_id'
          FROM jsonb_array_elements(h.criteria) AS t(criterion))
        AND NOT EXISTS (SELECT 1 FROM channel_product c WHERE c.workspace_id = ${workspaceId}
          AND c.channel_code = ${channel} AND c.entity_id = u.id)
    `.catch(normalizePostgresError);
    return rows.map(row => row.id);
  }
}

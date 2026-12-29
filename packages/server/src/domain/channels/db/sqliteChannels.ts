import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { ChannelsDatabase } from './channelsDatabase';
import { leftOutSql } from './sqliteChannelConditions';

export class SqliteChannelsDatabase extends SqliteDatabaseBase implements ChannelsDatabase {
  async listNarrowedWorkspaceIds() {
    return this.all(
      'SELECT DISTINCT workspace_id FROM channel WHERE criteria IS NOT NULL',
      [],
      row => row['workspace_id'] as string
    );
  }

  async listProducts(workspaceId: string, channel: string) {
    return this.all(
      `SELECT entity_id FROM channel_product WHERE workspace_id = ? AND channel_code = ?
       ORDER BY entity_id`,
      [workspaceId, channel],
      row => row['entity_id'] as string
    );
  }

  async addProducts(workspaceId: string, channel: string, ids: readonly string[]) {
    this.run(
      `INSERT INTO channel_product (workspace_id, channel_code, entity_id)
       SELECT ?, ?, value FROM json_each(?) WHERE TRUE ON CONFLICT DO NOTHING`,
      [workspaceId, channel, JSON.stringify(ids)]
    );
  }

  async removeProducts(workspaceId: string, channel: string, ids: readonly string[]) {
    this.run(
      `DELETE FROM channel_product WHERE workspace_id = ? AND channel_code = ?
         AND entity_id IN (SELECT value FROM json_each(?))`,
      [workspaceId, channel, JSON.stringify(ids)]
    );
  }

  async leftOut(workspaceId: string, channel: string, ids: readonly string[]) {
    return this.all(
      `SELECT r.value AS id FROM json_each(?) r WHERE ${leftOutSql('?', '?', 'r.value')}`,
      [JSON.stringify(ids), workspaceId, channel],
      row => row['id'] as string
    );
  }
}

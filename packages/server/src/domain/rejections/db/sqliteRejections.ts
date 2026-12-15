import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { ChannelRejectionDb, RejectionsDatabase } from './rejectionsDatabase';

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

const mapRejection = (row: Record<string, unknown>): ChannelRejectionDb => ({
  ...(row as unknown as ChannelRejectionDb),
  created_at: new Date(row['created_at'] as string)
});

export class SqliteRejectionsDatabase extends SqliteDatabaseBase implements RejectionsDatabase {
  async createRejections(rejections: ChannelRejectionDb[]) {
    for (const rejection of rejections) {
      this.run(
        `INSERT INTO channel_rejection (id, workspace_id, channel_code, entity_id, locale, field,
           code, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          rejection.id,
          rejection.workspace_id,
          rejection.channel_code,
          rejection.entity_id,
          rejection.locale,
          rejection.field,
          rejection.code,
          rejection.reason,
          rejection.created_at.toISOString()
        ]
      );
    }
  }

  async listRejections(workspaceId: string, entityIds: readonly string[], channelCode?: string) {
    if (entityIds.length === 0) return [];
    const channel = channelCode === undefined ? '' : ' AND channel_code = ?';
    return this.all(
      `SELECT * FROM channel_rejection
       WHERE workspace_id = ? AND entity_id IN (${marks(entityIds)})${channel}
       ORDER BY created_at, id`,
      [workspaceId, ...entityIds, ...(channelCode === undefined ? [] : [channelCode])],
      mapRejection
    );
  }

  async clearRejections(workspaceId: string, channelCode: string, entityIds: readonly string[]) {
    if (entityIds.length === 0) return 0;
    return this.run(
      `DELETE FROM channel_rejection
       WHERE workspace_id = ? AND channel_code = ? AND entity_id IN (${marks(entityIds)})`,
      [workspaceId, channelCode, ...entityIds]
    ).changes;
  }

  async deleteRejection(workspaceId: string, id: string) {
    return (
      this.run('DELETE FROM channel_rejection WHERE workspace_id = ? AND id = ?', [workspaceId, id])
        .changes === 1
    );
  }
}

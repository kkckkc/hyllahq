import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { ChannelRejectionDb, RejectionsDatabase } from './rejectionsDatabase';

export class PostgresRejectionsDatabase extends PostgresDatabaseBase implements RejectionsDatabase {
  async createRejections(rejections: ChannelRejectionDb[]) {
    for (const rejection of rejections) {
      await this.sql`
        INSERT INTO channel_rejection (id, workspace_id, channel_code, entity_id, locale, field,
          code, reason, created_at)
        VALUES (${rejection.id}, ${rejection.workspace_id}, ${rejection.channel_code},
          ${rejection.entity_id}, ${rejection.locale}, ${rejection.field}, ${rejection.code},
          ${rejection.reason}, ${rejection.created_at})
      `.catch(normalizePostgresError);
    }
  }

  async listRejections(workspaceId: string, entityIds: readonly string[], channelCode?: string) {
    if (entityIds.length === 0) return [];
    return [
      ...(await this.sql<ChannelRejectionDb[]>`
        SELECT * FROM channel_rejection
        WHERE workspace_id = ${workspaceId} AND entity_id = ANY (${[...entityIds]}::text[])
          ${channelCode === undefined ? this.sql`` : this.sql`AND channel_code = ${channelCode}`}
        ORDER BY created_at, id
      `.catch(normalizePostgresError))
    ];
  }

  async clearRejections(workspaceId: string, channelCode: string, entityIds: readonly string[]) {
    if (entityIds.length === 0) return 0;
    const result = await this.sql`
      DELETE FROM channel_rejection
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
        AND entity_id = ANY (${[...entityIds]}::text[])
    `.catch(normalizePostgresError);
    return result.count;
  }

  async deleteRejection(workspaceId: string, id: string) {
    const result = await this.sql`
      DELETE FROM channel_rejection WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }
}

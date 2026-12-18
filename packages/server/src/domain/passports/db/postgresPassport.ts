import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { ChannelPassportDb, PassportDatabase } from './passportDatabase';

export class PostgresPassportDatabase extends PostgresDatabaseBase implements PassportDatabase {
  async getPassport(workspaceId: string, channelCode: string) {
    const rows = await this.sql<ChannelPassportDb[]>`
      SELECT channel_code, public FROM channel_passport
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listPassports(workspaceId: string) {
    return await this.sql<ChannelPassportDb[]>`
      SELECT channel_code, public FROM channel_passport
      WHERE workspace_id = ${workspaceId} ORDER BY channel_code
    `.catch(normalizePostgresError);
  }

  async setPassport(workspaceId: string, passport: ChannelPassportDb) {
    await this.sql`
      INSERT INTO channel_passport (workspace_id, channel_code, public)
      VALUES (${workspaceId}, ${passport.channel_code}, ${passport.public})
      ON CONFLICT (workspace_id, channel_code) DO UPDATE SET public = EXCLUDED.public
    `.catch(normalizePostgresError);
  }

  async removePassport(workspaceId: string, channelCode: string) {
    const rows = await this.sql`
      DELETE FROM channel_passport
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
      RETURNING channel_code
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }
}

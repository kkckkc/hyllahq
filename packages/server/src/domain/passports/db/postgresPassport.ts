import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { ChannelPassportDb, PassportDatabase } from './passportDatabase';

export class PostgresPassportDatabase extends PostgresDatabaseBase implements PassportDatabase {
  async getPassport(workspaceId: string, channelCode: string) {
    const rows = await this.sql<ChannelPassportDb[]>`
      SELECT channel_code, public, gtin_attribute, batch_attribute, serial_attribute, target_template, serial_items
      FROM channel_passport
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listPassports(workspaceId: string) {
    return await this.sql<ChannelPassportDb[]>`
      SELECT channel_code, public, gtin_attribute, batch_attribute, serial_attribute, target_template, serial_items
      FROM channel_passport
      WHERE workspace_id = ${workspaceId} ORDER BY channel_code
    `.catch(normalizePostgresError);
  }

  async setPassport(workspaceId: string, passport: ChannelPassportDb) {
    await this.sql`
      INSERT INTO channel_passport
        (workspace_id, channel_code, public, gtin_attribute, batch_attribute, serial_attribute, target_template,
          serial_items)
      VALUES (${workspaceId}, ${passport.channel_code}, ${passport.public}, ${passport.gtin_attribute},
        ${passport.batch_attribute}, ${passport.serial_attribute}, ${passport.target_template},
        ${passport.serial_items})
      ON CONFLICT (workspace_id, channel_code) DO UPDATE SET
        public = EXCLUDED.public, gtin_attribute = EXCLUDED.gtin_attribute,
        batch_attribute = EXCLUDED.batch_attribute, serial_attribute = EXCLUDED.serial_attribute,
        target_template = EXCLUDED.target_template, serial_items = EXCLUDED.serial_items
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

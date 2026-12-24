import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import {
  type ChannelPassportDb,
  type PassportDatabase,
  type PassportGrantDb,
  USE_RECORD_INTERVAL_MS
} from './passportDatabase';

type GrantRow = Omit<PassportGrantDb, 'record_ids'> & { record_ids: string };

const toGrant = (row: GrantRow): PassportGrantDb => ({
  ...row,
  record_ids: JSON.parse(row.record_ids) as string[]
});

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

  async createGrant(grant: PassportGrantDb) {
    await this.sql`
      INSERT INTO passport_access_grant ${this.sql({
        ...grant,
        record_ids: JSON.stringify(grant.record_ids)
      })}
    `.catch(normalizePostgresError);
  }

  async listGrants(workspaceId: string, channelCode: string) {
    const rows = await this.sql<GrantRow[]>`
      SELECT * FROM passport_access_grant
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
      ORDER BY created_at DESC, id
    `.catch(normalizePostgresError);
    return rows.map(toGrant);
  }

  async getGrantByHash(hash: string) {
    const rows = await this.sql<GrantRow[]>`
      SELECT * FROM passport_access_grant WHERE code_hash = ${hash}
    `.catch(normalizePostgresError);
    return rows[0] ? toGrant(rows[0]) : null;
  }

  async revokeGrant(workspaceId: string, channelCode: string, id: string, at: Date) {
    const rows = await this.sql<GrantRow[]>`
      UPDATE passport_access_grant SET revoked_at = ${at}
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode} AND id = ${id}
        AND revoked_at IS NULL
      RETURNING *
    `.catch(normalizePostgresError);
    return rows[0] ? toGrant(rows[0]) : null;
  }

  async recordGrantUse(id: string, at: Date) {
    const cutoff = new Date(at.getTime() - USE_RECORD_INTERVAL_MS);
    await this.sql`
      UPDATE passport_access_grant SET last_used_at = ${at}
      WHERE id = ${id} AND (last_used_at IS NULL OR last_used_at <= ${cutoff})
    `.catch(normalizePostgresError);
  }
}

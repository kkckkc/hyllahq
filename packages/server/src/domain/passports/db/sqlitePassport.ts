import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import {
  type ChannelPassportDb,
  type PassportDatabase,
  type PassportGrantDb,
  USE_RECORD_INTERVAL_MS
} from './passportDatabase';

const toPassport = (row: Record<string, unknown>): ChannelPassportDb => ({
  channel_code: row['channel_code'] as string,
  public: row['public'] === 1,
  gtin_attribute: (row['gtin_attribute'] as string | null) ?? null,
  batch_attribute: (row['batch_attribute'] as string | null) ?? null,
  serial_attribute: (row['serial_attribute'] as string | null) ?? null,
  target_template: (row['target_template'] as string | null) ?? null,
  serial_items: row['serial_items'] === 1
});

const toDate = (value: unknown) => (value === null ? null : new Date(value as string));

const toGrant = (row: Record<string, unknown>): PassportGrantDb => ({
  ...(row as PassportGrantDb),
  record_ids: JSON.parse(row['record_ids'] as string) as string[],
  created_at: new Date(row['created_at'] as string),
  expires_at: new Date(row['expires_at'] as string),
  last_used_at: toDate(row['last_used_at']),
  revoked_at: toDate(row['revoked_at'])
});

export class SqlitePassportDatabase extends SqliteDatabaseBase implements PassportDatabase {
  async getPassport(workspaceId: string, channelCode: string) {
    return this.get(
      'SELECT * FROM channel_passport WHERE workspace_id = ? AND channel_code = ?',
      [workspaceId, channelCode],
      toPassport
    );
  }

  async listPassports(workspaceId: string) {
    return this.all(
      'SELECT * FROM channel_passport WHERE workspace_id = ? ORDER BY channel_code',
      [workspaceId],
      toPassport
    );
  }

  async setPassport(workspaceId: string, passport: ChannelPassportDb) {
    this.run(
      `INSERT INTO channel_passport
         (workspace_id, channel_code, public, gtin_attribute, batch_attribute, serial_attribute, target_template,
          serial_items)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, channel_code) DO UPDATE SET
         public = excluded.public, gtin_attribute = excluded.gtin_attribute,
         batch_attribute = excluded.batch_attribute, serial_attribute = excluded.serial_attribute,
         target_template = excluded.target_template, serial_items = excluded.serial_items`,
      [
        workspaceId,
        passport.channel_code,
        passport.public ? 1 : 0,
        passport.gtin_attribute,
        passport.batch_attribute,
        passport.serial_attribute,
        passport.target_template,
        passport.serial_items ? 1 : 0
      ]
    );
  }

  async removePassport(workspaceId: string, channelCode: string) {
    return (
      this.run('DELETE FROM channel_passport WHERE workspace_id = ? AND channel_code = ?', [
        workspaceId,
        channelCode
      ]).changes > 0
    );
  }

  async createGrant(grant: PassportGrantDb) {
    this.run(
      `INSERT INTO passport_access_grant
         (id, workspace_id, channel_code, name, audience, record_ids, code_hash, prefix,
          created_at, created_by, expires_at, last_used_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        grant.id,
        grant.workspace_id,
        grant.channel_code,
        grant.name,
        grant.audience,
        JSON.stringify(grant.record_ids),
        grant.code_hash,
        grant.prefix,
        grant.created_at.toISOString(),
        grant.created_by,
        grant.expires_at.toISOString(),
        grant.last_used_at?.toISOString() ?? null,
        grant.revoked_at?.toISOString() ?? null
      ]
    );
  }

  async listGrants(workspaceId: string, channelCode: string) {
    return this.all(
      `SELECT * FROM passport_access_grant WHERE workspace_id = ? AND channel_code = ?
       ORDER BY created_at DESC, id`,
      [workspaceId, channelCode],
      toGrant
    );
  }

  async getGrantByHash(hash: string) {
    return this.get('SELECT * FROM passport_access_grant WHERE code_hash = ?', [hash], toGrant);
  }

  async revokeGrant(workspaceId: string, channelCode: string, id: string, at: Date) {
    return this.get(
      `UPDATE passport_access_grant SET revoked_at = ?
       WHERE workspace_id = ? AND channel_code = ? AND id = ? AND revoked_at IS NULL
       RETURNING *`,
      [at.toISOString(), workspaceId, channelCode, id],
      toGrant
    );
  }

  async recordGrantUse(id: string, at: Date) {
    const cutoff = new Date(at.getTime() - USE_RECORD_INTERVAL_MS);
    this.run(
      `UPDATE passport_access_grant SET last_used_at = ?
       WHERE id = ? AND (last_used_at IS NULL OR last_used_at <= ?)`,
      [at.toISOString(), id, cutoff.toISOString()]
    );
  }
}

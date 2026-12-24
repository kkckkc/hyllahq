import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { ChannelPassportDb, PassportDatabase } from './passportDatabase';

const toPassport = (row: Record<string, unknown>): ChannelPassportDb => ({
  channel_code: row['channel_code'] as string,
  public: row['public'] === 1,
  gtin_attribute: (row['gtin_attribute'] as string | null) ?? null,
  batch_attribute: (row['batch_attribute'] as string | null) ?? null,
  serial_attribute: (row['serial_attribute'] as string | null) ?? null,
  target_template: (row['target_template'] as string | null) ?? null,
  serial_items: row['serial_items'] === 1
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
}

import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { ChannelPassportDb, PassportDatabase } from './passportDatabase';

const toPassport = (row: Record<string, unknown>): ChannelPassportDb => ({
  channel_code: row['channel_code'] as string,
  public: row['public'] === 1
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
      `INSERT INTO channel_passport (workspace_id, channel_code, public) VALUES (?, ?, ?)
       ON CONFLICT (workspace_id, channel_code) DO UPDATE SET public = excluded.public`,
      [workspaceId, passport.channel_code, passport.public ? 1 : 0]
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

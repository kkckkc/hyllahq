import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { ChannelDb, LocaleDb, LocalesDatabase } from './localesDatabase';

const mapLocale = (row: Record<string, unknown>): LocaleDb => ({
  ...(row as LocaleDb),
  created_at: new Date(row['created_at'] as string)
});

type Link = { channel_code: string; locale_code: string };

export class SqliteLocalesDatabase extends SqliteDatabaseBase implements LocalesDatabase {
  async listLocales(workspaceId: string) {
    return this.all(
      'SELECT * FROM locale WHERE workspace_id = ? ORDER BY code',
      [workspaceId],
      mapLocale
    );
  }

  async getLocale(workspaceId: string, code: string) {
    return this.get(
      'SELECT * FROM locale WHERE workspace_id = ? AND code = ?',
      [workspaceId, code],
      mapLocale
    );
  }

  async createLocale(locale: LocaleDb) {
    this.run(
      `INSERT INTO locale (workspace_id, code, label, fallback_code, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [
        locale.workspace_id,
        locale.code,
        locale.label,
        locale.fallback_code,
        locale.created_at.toISOString()
      ]
    );
  }

  async updateLocale(
    workspaceId: string,
    code: string,
    changes: Pick<LocaleDb, 'label' | 'fallback_code'>
  ) {
    const result = this.run(
      'UPDATE locale SET label = ?, fallback_code = ? WHERE workspace_id = ? AND code = ?',
      [changes.label, changes.fallback_code, workspaceId, code]
    );
    return result.changes === 1;
  }

  async isLocaleInUse(workspaceId: string, code: string) {
    const row = this.get<Record<string, unknown>>(
      `SELECT 1 AS used WHERE EXISTS (
         SELECT 1 FROM channel_locale WHERE workspace_id = ? AND locale_code = ?)
       OR EXISTS (
         SELECT 1 FROM locale WHERE workspace_id = ? AND fallback_code = ?)
       OR EXISTS (
         SELECT 1 FROM value_candidate WHERE workspace_id = ? AND locale = ?)`,
      [workspaceId, code, workspaceId, code, workspaceId, code]
    );
    return row !== null;
  }

  async deleteLocale(workspaceId: string, code: string) {
    const result = this.run('DELETE FROM locale WHERE workspace_id = ? AND code = ?', [
      workspaceId,
      code
    ]);
    return result.changes === 1;
  }

  async listChannels(workspaceId: string) {
    const rows = this.all(
      'SELECT * FROM channel WHERE workspace_id = ? ORDER BY code',
      [workspaceId],
      row => row
    );
    const links = this.all(
      `SELECT channel_code, locale_code FROM channel_locale WHERE workspace_id = ?
       ORDER BY locale_code`,
      [workspaceId],
      row => row as Link
    );
    return rows.map(row => this.mapChannel(row, links));
  }

  async getChannel(workspaceId: string, code: string) {
    const row = this.get<Record<string, unknown>>(
      'SELECT * FROM channel WHERE workspace_id = ? AND code = ?',
      [workspaceId, code]
    );
    if (!row) return null;
    const links = this.all(
      `SELECT channel_code, locale_code FROM channel_locale
       WHERE workspace_id = ? AND channel_code = ? ORDER BY locale_code`,
      [workspaceId, code],
      link => link as Link
    );
    return this.mapChannel(row, links);
  }

  async createChannel(channel: ChannelDb) {
    this.run(
      `INSERT INTO channel (workspace_id, code, label, syndication_level, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [
        channel.workspace_id,
        channel.code,
        channel.label,
        channel.syndication_level,
        channel.created_at.toISOString()
      ]
    );
    for (const localeCode of new Set(channel.locale_codes)) {
      this.run(
        `INSERT INTO channel_locale (workspace_id, channel_code, locale_code)
         VALUES (?, ?, ?)`,
        [channel.workspace_id, channel.code, localeCode]
      );
    }
  }

  async updateChannel(
    workspaceId: string,
    code: string,
    changes: Pick<ChannelDb, 'label' | 'locale_codes' | 'syndication_level'>
  ) {
    const result = this.run(
      'UPDATE channel SET label = ?, syndication_level = ? WHERE workspace_id = ? AND code = ?',
      [changes.label, changes.syndication_level, workspaceId, code]
    );
    if (result.changes !== 1) return false;
    this.run('DELETE FROM channel_locale WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    for (const localeCode of new Set(changes.locale_codes)) {
      this.run(
        `INSERT INTO channel_locale (workspace_id, channel_code, locale_code)
         VALUES (?, ?, ?)`,
        [workspaceId, code, localeCode]
      );
    }
    return true;
  }

  async isChannelInUse(workspaceId: string, code: string) {
    const row = this.get<Record<string, unknown>>(
      `SELECT 1 AS used WHERE EXISTS (
         SELECT 1 FROM category_tree WHERE workspace_id = ? AND channel_code = ?)
       OR EXISTS (
         SELECT 1 FROM requirement WHERE workspace_id = ? AND channel = ?)
       OR EXISTS (
         SELECT 1 FROM value_candidate WHERE workspace_id = ? AND channel = ?)`,
      [workspaceId, code, workspaceId, code, workspaceId, code]
    );
    return row !== null;
  }

  async deleteChannel(workspaceId: string, code: string) {
    this.run('DELETE FROM channel_locale WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    const result = this.run('DELETE FROM channel WHERE workspace_id = ? AND code = ?', [
      workspaceId,
      code
    ]);
    return result.changes === 1;
  }

  async setChannelSyndicationLevel(workspaceId: string, code: string, level: number | null) {
    const result = this.run(
      'UPDATE channel SET syndication_level = ? WHERE workspace_id = ? AND code = ?',
      [level, workspaceId, code]
    );
    return result.changes === 1;
  }

  private mapChannel(row: Record<string, unknown>, links: Link[]): ChannelDb {
    return {
      workspace_id: row['workspace_id'] as string,
      code: row['code'] as string,
      label: row['label'] as string,
      syndication_level: (row['syndication_level'] as number | null) ?? null,
      locale_codes: links.filter(link => link.channel_code === row['code']).map(l => l.locale_code),
      created_at: new Date(row['created_at'] as string)
    };
  }
}

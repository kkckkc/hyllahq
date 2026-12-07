import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { ChannelDb, LocaleDb, LocalesDatabase } from './localesDatabase';

type ChannelRow = Omit<ChannelDb, 'locale_codes'>;
type Link = { channel_code: string; locale_code: string };

const toChannel = (row: ChannelRow, links: Link[]): ChannelDb => ({
  ...row,
  locale_codes: links.filter(link => link.channel_code === row.code).map(l => l.locale_code)
});

export class PostgresLocalesDatabase extends PostgresDatabaseBase implements LocalesDatabase {
  async listLocales(workspaceId: string) {
    return await this.sql<LocaleDb[]>`
      SELECT * FROM locale WHERE workspace_id = ${workspaceId} ORDER BY code
    `.catch(normalizePostgresError);
  }

  async getLocale(workspaceId: string, code: string) {
    const rows = await this.sql<LocaleDb[]>`
      SELECT * FROM locale WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createLocale(locale: LocaleDb) {
    await this.sql`INSERT INTO locale ${this.sql(locale)}`.catch(normalizePostgresError);
  }

  async updateLocale(
    workspaceId: string,
    code: string,
    changes: Pick<LocaleDb, 'label' | 'fallback_code'>
  ) {
    const result = await this.sql`
      UPDATE locale SET label = ${changes.label}, fallback_code = ${changes.fallback_code}
      WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async isLocaleInUse(workspaceId: string, code: string) {
    const rows = await this.sql`
      SELECT 1 AS used WHERE EXISTS (
        SELECT 1 FROM channel_locale WHERE workspace_id = ${workspaceId} AND locale_code = ${code})
      OR EXISTS (
        SELECT 1 FROM locale WHERE workspace_id = ${workspaceId} AND fallback_code = ${code})
      OR EXISTS (
        SELECT 1 FROM value_candidate WHERE workspace_id = ${workspaceId} AND locale = ${code})
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async deleteLocale(workspaceId: string, code: string) {
    const result = await this.sql`
      DELETE FROM locale WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async listChannels(workspaceId: string) {
    const rows = await this.sql<ChannelRow[]>`
      SELECT * FROM channel WHERE workspace_id = ${workspaceId} ORDER BY code
    `.catch(normalizePostgresError);
    const links = await this.sql<Link[]>`
      SELECT channel_code, locale_code FROM channel_locale
      WHERE workspace_id = ${workspaceId} ORDER BY locale_code
    `.catch(normalizePostgresError);
    return rows.map(row => toChannel(row, links));
  }

  async getChannel(workspaceId: string, code: string) {
    const rows = await this.sql<ChannelRow[]>`
      SELECT * FROM channel WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    const row = rows[0];
    if (!row) return null;
    const links = await this.sql<Link[]>`
      SELECT channel_code, locale_code FROM channel_locale
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code} ORDER BY locale_code
    `.catch(normalizePostgresError);
    return toChannel(row, links);
  }

  async updateChannel(
    workspaceId: string,
    code: string,
    changes: Pick<ChannelDb, 'label' | 'locale_codes' | 'syndication_level'>
  ) {
    const result = await this.sql`
      UPDATE channel SET label = ${changes.label}, syndication_level = ${changes.syndication_level}
      WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    if (result.count !== 1) return false;
    await this.sql`
      DELETE FROM channel_locale WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    for (const localeCode of new Set(changes.locale_codes)) {
      await this.sql`
        INSERT INTO channel_locale (workspace_id, channel_code, locale_code)
        VALUES (${workspaceId}, ${code}, ${localeCode})
      `.catch(normalizePostgresError);
    }
    return true;
  }

  async isChannelInUse(workspaceId: string, code: string) {
    const rows = await this.sql`
      SELECT 1 AS used WHERE EXISTS (
        SELECT 1 FROM category_tree WHERE workspace_id = ${workspaceId} AND channel_code = ${code})
      OR EXISTS (
        SELECT 1 FROM requirement WHERE workspace_id = ${workspaceId} AND channel = ${code})
      OR EXISTS (
        SELECT 1 FROM value_candidate WHERE workspace_id = ${workspaceId} AND channel = ${code})
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async deleteChannel(workspaceId: string, code: string) {
    await this.sql`
      DELETE FROM channel_locale WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    const result = await this.sql`
      DELETE FROM channel WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async setChannelSyndicationLevel(workspaceId: string, code: string, level: number | null) {
    const result = await this.sql`
      UPDATE channel SET syndication_level = ${level}
      WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async createChannel(channel: ChannelDb) {
    const { locale_codes, ...row } = channel;
    await this.sql`INSERT INTO channel ${this.sql(row)}`.catch(normalizePostgresError);
    for (const localeCode of new Set(locale_codes)) {
      await this.sql`
        INSERT INTO channel_locale (workspace_id, channel_code, locale_code)
        VALUES (${channel.workspace_id}, ${channel.code}, ${localeCode})
      `.catch(normalizePostgresError);
    }
  }
}

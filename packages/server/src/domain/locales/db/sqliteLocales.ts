import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  ChannelAttributeMapping,
  ChannelDb,
  ChannelTreeLink,
  LocaleDb,
  LocalesDatabase
} from './localesDatabase';

const mapLocale = (row: Record<string, unknown>): LocaleDb => ({
  ...(row as LocaleDb),
  enabled: row['enabled'] === 1,
  created_at: new Date(row['created_at'] as string)
});

type Link = { channel_code: string; locale_code: string };
type TreeLink = ChannelTreeLink & { channel_code: string };
type CurrencyLink = { channel_code: string; currency_code: string };
type MappingLink = ChannelAttributeMapping & { channel_code: string };
type ChannelLinks = {
  links: Link[];
  trees: TreeLink[];
  currencies: CurrencyLink[];
  mappings: MappingLink[];
};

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
      `INSERT INTO locale (workspace_id, code, label, fallback_code, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        locale.workspace_id,
        locale.code,
        locale.label,
        locale.fallback_code,
        locale.enabled ? 1 : 0,
        locale.created_at.toISOString()
      ]
    );
  }

  async updateLocale(
    workspaceId: string,
    code: string,
    changes: Pick<LocaleDb, 'label' | 'fallback_code' | 'enabled'>
  ) {
    const result = this.run(
      `UPDATE locale SET label = ?, fallback_code = ?, enabled = ?
       WHERE workspace_id = ? AND code = ?`,
      [changes.label, changes.fallback_code, changes.enabled ? 1 : 0, workspaceId, code]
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
         SELECT 1 FROM value_candidate WHERE workspace_id = ? AND locale = ?)
       OR EXISTS (
         SELECT 1 FROM member_grant_locale WHERE workspace_id = ? AND locale_code = ?)`,
      [workspaceId, code, workspaceId, code, workspaceId, code, workspaceId, code]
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
    const trees = this.all(
      `SELECT channel_code, tree_code, role FROM channel_category_tree
       WHERE workspace_id = ? ORDER BY tree_code, role`,
      [workspaceId],
      row => row as TreeLink
    );
    const currencies = this.all(
      `SELECT channel_code, currency_code FROM channel_currency WHERE workspace_id = ?
       ORDER BY currency_code`,
      [workspaceId],
      row => row as CurrencyLink
    );
    const mappings = this.all(
      `SELECT channel_code, attribute_id, target_field FROM channel_attribute_mapping
       WHERE workspace_id = ? ORDER BY target_field`,
      [workspaceId],
      row => row as MappingLink
    );
    return rows.map(row => this.mapChannel(row, { links, trees, currencies, mappings }));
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
    const trees = this.all(
      `SELECT channel_code, tree_code, role FROM channel_category_tree
       WHERE workspace_id = ? AND channel_code = ? ORDER BY tree_code, role`,
      [workspaceId, code],
      link => link as TreeLink
    );
    const currencies = this.all(
      `SELECT channel_code, currency_code FROM channel_currency
       WHERE workspace_id = ? AND channel_code = ? ORDER BY currency_code`,
      [workspaceId, code],
      link => link as CurrencyLink
    );
    const mappings = this.all(
      `SELECT channel_code, attribute_id, target_field FROM channel_attribute_mapping
       WHERE workspace_id = ? AND channel_code = ? ORDER BY target_field`,
      [workspaceId, code],
      link => link as MappingLink
    );
    return this.mapChannel(row, { links, trees, currencies, mappings });
  }

  async createChannel(channel: ChannelDb) {
    this.run(
      `INSERT INTO channel (workspace_id, code, label, catalog_code, syndication_level, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        channel.workspace_id,
        channel.code,
        channel.label,
        channel.catalog_code,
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
    this.replaceTrees(channel.workspace_id, channel.code, channel.category_trees);
    this.replaceCurrenciesAndMappings(channel.workspace_id, channel.code, channel);
  }

  async updateChannel(
    workspaceId: string,
    code: string,
    changes: Pick<
      ChannelDb,
      | 'label'
      | 'catalog_code'
      | 'locale_codes'
      | 'category_trees'
      | 'syndication_level'
      | 'currency_codes'
      | 'attribute_mappings'
    >
  ) {
    const result = this.run(
      `UPDATE channel SET label = ?, catalog_code = ?, syndication_level = ?
       WHERE workspace_id = ? AND code = ?`,
      [changes.label, changes.catalog_code, changes.syndication_level, workspaceId, code]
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
    this.replaceTrees(workspaceId, code, changes.category_trees);
    this.replaceCurrenciesAndMappings(workspaceId, code, changes);
    return true;
  }

  async isChannelInUse(workspaceId: string, code: string) {
    const row = this.get<Record<string, unknown>>(
      `SELECT 1 AS used WHERE EXISTS (
         SELECT 1 FROM requirement WHERE workspace_id = ? AND channel = ?)
       OR EXISTS (
         SELECT 1 FROM value_candidate WHERE workspace_id = ? AND channel = ?)`,
      [workspaceId, code, workspaceId, code]
    );
    return row !== null;
  }

  async deleteChannel(workspaceId: string, code: string) {
    this.run('DELETE FROM channel_currency WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    this.run('DELETE FROM channel_attribute_mapping WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    this.run('DELETE FROM channel_locale WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    this.run('DELETE FROM channel_category_tree WHERE workspace_id = ? AND channel_code = ?', [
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

  private replaceTrees(workspaceId: string, code: string, trees: ChannelTreeLink[]) {
    this.run('DELETE FROM channel_category_tree WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    for (const { tree_code, role } of trees) {
      this.run(
        `INSERT OR IGNORE INTO channel_category_tree (workspace_id, channel_code, tree_code, role)
         VALUES (?, ?, ?, ?)`,
        [workspaceId, code, tree_code, role]
      );
    }
  }

  private replaceCurrenciesAndMappings(
    workspaceId: string,
    code: string,
    changes: Pick<ChannelDb, 'currency_codes' | 'attribute_mappings'>
  ) {
    this.run('DELETE FROM channel_currency WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    for (const currency of new Set(changes.currency_codes)) {
      this.run(
        `INSERT INTO channel_currency (workspace_id, channel_code, currency_code)
         VALUES (?, ?, ?)`,
        [workspaceId, code, currency]
      );
    }
    this.run('DELETE FROM channel_attribute_mapping WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    for (const { attribute_id, target_field } of changes.attribute_mappings) {
      this.run(
        `INSERT INTO channel_attribute_mapping (workspace_id, channel_code, attribute_id, target_field)
         VALUES (?, ?, ?, ?)`,
        [workspaceId, code, attribute_id, target_field]
      );
    }
  }

  private mapChannel(
    row: Record<string, unknown>,
    { links, trees, currencies, mappings }: ChannelLinks
  ): ChannelDb {
    return {
      workspace_id: row['workspace_id'] as string,
      code: row['code'] as string,
      label: row['label'] as string,
      catalog_code: (row['catalog_code'] as string | null) ?? null,
      syndication_level: (row['syndication_level'] as number | null) ?? null,
      locale_codes: links.filter(link => link.channel_code === row['code']).map(l => l.locale_code),
      category_trees: trees
        .filter(link => link.channel_code === row['code'])
        .map(({ tree_code, role }) => ({ tree_code, role })),
      currency_codes: currencies
        .filter(link => link.channel_code === row['code'])
        .map(link => link.currency_code),
      attribute_mappings: mappings
        .filter(link => link.channel_code === row['code'])
        .map(({ attribute_id, target_field }) => ({ attribute_id, target_field })),
      created_at: new Date(row['created_at'] as string)
    };
  }
}

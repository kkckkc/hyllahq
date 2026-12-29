import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import {
  type MappingRow,
  type TemplateRow,
  toMapping,
  toTemplate,
  toTransform
} from './channelMappingRows';
import {
  type ChannelChanges,
  type ChannelDb,
  type ChannelPause,
  type ChannelTreeLink,
  LABELLED_TABLES,
  type LocaleChanges,
  type LocaleDb,
  type LocaleInput,
  type LocalesDatabase,
  ownCodes
} from './localesDatabase';

const mapLocale = (row: Record<string, unknown>): LocaleDb => ({
  ...(row as LocaleDb),
  enabled: row['enabled'] === 1,
  review_translations: row['review_translations'] === 1,
  is_model_language: row['is_model_language'] === 1,
  created_at: new Date(row['created_at'] as string)
});

type Link = { channel_code: string; locale_code: string };
type TreeLink = ChannelTreeLink & { channel_code: string };
type CurrencyLink = { channel_code: string; currency_code: string };
type ChannelLinks = {
  links: Link[];
  trees: TreeLink[];
  currencies: CurrencyLink[];
  mappings: MappingRow[];
  templates: TemplateRow[];
};

const CHANNELS = `SELECT c.*, COALESCE(u.display_name, u.username) AS paused_by_name
  FROM channel c LEFT JOIN app_user u ON u.id = c.paused_by`;

export class SqliteLocalesDatabase extends SqliteDatabaseBase implements LocalesDatabase {
  async lockLocales() {
    // The transaction's BEGIN IMMEDIATE already serializes writes.
  }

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

  async createLocale(locale: LocaleInput) {
    this.run(
      `INSERT INTO locale (workspace_id, code, label, fallback_code, enabled, review_translations,
         created_at, is_model_language)
       VALUES (?, ?, ?, ?, ?, ?, ?,
         NOT EXISTS (SELECT 1 FROM locale WHERE workspace_id = ? AND is_model_language))`,
      [
        locale.workspace_id,
        locale.code,
        locale.label,
        locale.fallback_code,
        locale.enabled ? 1 : 0,
        (locale.review_translations ?? false) ? 1 : 0,
        locale.created_at.toISOString(),
        locale.workspace_id
      ]
    );
  }

  async updateLocale(workspaceId: string, code: string, changes: LocaleChanges) {
    const result = this.run(
      `UPDATE locale SET label = ?, fallback_code = ?, enabled = ?,
         review_translations = coalesce(?, review_translations)
       WHERE workspace_id = ? AND code = ?`,
      [
        changes.label,
        changes.fallback_code,
        changes.enabled ? 1 : 0,
        changes.review_translations === undefined ? null : changes.review_translations ? 1 : 0,
        workspaceId,
        code
      ]
    );
    return result.changes === 1;
  }

  async isLocaleInUse(workspaceId: string, code: string) {
    const row = this.get<Record<string, unknown>>(
      `SELECT 1 AS used WHERE EXISTS (
         SELECT 1 FROM channel_locale WHERE workspace_id = ? AND locale_code = ?)
       OR EXISTS (
         SELECT 1 FROM catalog_locale WHERE workspace_id = ? AND locale_code = ?)
       OR EXISTS (
         SELECT 1 FROM locale WHERE workspace_id = ? AND fallback_code = ?)
       OR EXISTS (
         SELECT 1 FROM value_candidate WHERE workspace_id = ? AND locale = ?)
       OR EXISTS (
         SELECT 1 FROM member_grant_locale WHERE workspace_id = ? AND locale_code = ?)
       OR EXISTS (
         SELECT 1 FROM asset_link_alt WHERE workspace_id = ? AND locale = ?)
       OR EXISTS (
         SELECT 1 FROM asset_locale_file WHERE workspace_id = ? AND locale = ?)
       OR EXISTS (
         SELECT 1 FROM asset_alt WHERE workspace_id = ? AND locale = ?)`,
      [
        workspaceId,
        code,
        workspaceId,
        code,
        workspaceId,
        code,
        workspaceId,
        code,
        workspaceId,
        code,
        workspaceId,
        code,
        workspaceId,
        code,
        workspaceId,
        code
      ]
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

  async getModelLanguage(workspaceId: string) {
    const row = this.get<{ code: string }>(
      'SELECT code FROM locale WHERE workspace_id = ? AND is_model_language',
      [workspaceId]
    );
    return row?.code ?? null;
  }

  async setModelLanguage(workspaceId: string, code: string) {
    const before = await this.getModelLanguage(workspaceId);
    if (before === code) return;
    // Quoted, as a code can hold a hyphen
    const to = `$."${code}"`;
    for (const table of LABELLED_TABLES) {
      this.run(
        `UPDATE ${table} SET label = json_extract(labels, ?),
           labels = CASE WHEN ? IS NULL THEN json_remove(labels, ?)
             ELSE json_set(json_remove(labels, ?), ?, label) END
         WHERE workspace_id = ? AND json_extract(labels, ?) IS NOT NULL`,
        [to, before, to, to, `$."${before}"`, workspaceId, to]
      );
    }
    // Cleared first, as there can be only one
    this.run('UPDATE locale SET is_model_language = 0 WHERE workspace_id = ? AND code = ?', [
      workspaceId,
      before
    ]);
    this.run('UPDATE locale SET is_model_language = 1 WHERE workspace_id = ? AND code = ?', [
      workspaceId,
      code
    ]);
  }

  async deleteModelLabels(workspaceId: string, code: string) {
    const path = `$."${code}"`;
    for (const table of LABELLED_TABLES) {
      this.run(
        `UPDATE ${table} SET labels = json_remove(labels, ?)
         WHERE workspace_id = ? AND json_extract(labels, ?) IS NOT NULL`,
        [path, workspaceId, path]
      );
    }
  }

  async listChannels(workspaceId: string) {
    const rows = this.all(
      `${CHANNELS} WHERE c.workspace_id = ? ORDER BY c.code`,
      [workspaceId],
      row => row
    );
    const links = this.all(
      `SELECT channel_code, locale_code FROM channel_locale WHERE workspace_id = ?
       UNION ALL
       SELECT c.code, f.locale_code FROM channel c
       JOIN catalog_locale f ON f.workspace_id = c.workspace_id AND f.catalog_code = c.catalog_code
       WHERE c.workspace_id = ? AND c.locales_from_catalog
       ORDER BY locale_code`,
      [workspaceId, workspaceId],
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
       UNION ALL
       SELECT c.code, f.currency_code FROM channel c
       JOIN catalog_currency f ON f.workspace_id = c.workspace_id AND f.catalog_code = c.catalog_code
       WHERE c.workspace_id = ? AND c.currencies_from_catalog
       ORDER BY currency_code`,
      [workspaceId, workspaceId],
      row => row as CurrencyLink
    );
    const mappings = this.all(
      `SELECT channel_code, attribute_id, target_field, transform FROM channel_attribute_mapping
       WHERE workspace_id = ? ORDER BY target_field`,
      [workspaceId],
      row => row as MappingRow
    );
    const templates = this.all(
      `SELECT channel_code, target_field, template, locale_templates, result_limit FROM channel_template
       WHERE workspace_id = ? ORDER BY target_field`,
      [workspaceId],
      row => row as TemplateRow
    );
    return rows.map(row => this.mapChannel(row, { links, trees, currencies, mappings, templates }));
  }

  async getChannel(workspaceId: string, code: string) {
    const row = this.get<Record<string, unknown>>(
      `${CHANNELS} WHERE c.workspace_id = ? AND c.code = ?`,
      [workspaceId, code]
    );
    if (!row) return null;
    const links = this.all(
      `SELECT channel_code, locale_code FROM channel_locale WHERE workspace_id = ? AND channel_code = ?
       UNION ALL
       SELECT c.code, f.locale_code FROM channel c
       JOIN catalog_locale f ON f.workspace_id = c.workspace_id AND f.catalog_code = c.catalog_code
       WHERE c.workspace_id = ? AND c.locales_from_catalog AND c.code = ?
       ORDER BY locale_code`,
      [workspaceId, code, workspaceId, code],
      link => link as Link
    );
    const trees = this.all(
      `SELECT channel_code, tree_code, role FROM channel_category_tree
       WHERE workspace_id = ? AND channel_code = ? ORDER BY tree_code, role`,
      [workspaceId, code],
      link => link as TreeLink
    );
    const currencies = this.all(
      `SELECT channel_code, currency_code FROM channel_currency WHERE workspace_id = ? AND channel_code = ?
       UNION ALL
       SELECT c.code, f.currency_code FROM channel c
       JOIN catalog_currency f ON f.workspace_id = c.workspace_id AND f.catalog_code = c.catalog_code
       WHERE c.workspace_id = ? AND c.currencies_from_catalog AND c.code = ?
       ORDER BY currency_code`,
      [workspaceId, code, workspaceId, code],
      link => link as CurrencyLink
    );
    const mappings = this.all(
      `SELECT channel_code, attribute_id, target_field, transform FROM channel_attribute_mapping
       WHERE workspace_id = ? AND channel_code = ? ORDER BY target_field`,
      [workspaceId, code],
      link => link as MappingRow
    );
    const templates = this.all(
      `SELECT channel_code, target_field, template, locale_templates, result_limit FROM channel_template
       WHERE workspace_id = ? AND channel_code = ? ORDER BY target_field`,
      [workspaceId, code],
      link => link as TemplateRow
    );
    return this.mapChannel(row, { links, trees, currencies, mappings, templates });
  }

  async createChannel(channel: ChannelDb) {
    this.run(
      `INSERT INTO channel (workspace_id, code, label, catalog_code, syndication_level, created_at, content_generation, requires_category, locales_from_catalog, currencies_from_catalog, criteria)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        channel.workspace_id,
        channel.code,
        channel.label,
        channel.catalog_code,
        channel.syndication_level,
        channel.created_at.toISOString(),
        channel.content_generation == null ? null : JSON.stringify(channel.content_generation),
        channel.requires_category ? 1 : 0,
        Number(channel.locales_from === 'catalog'),
        Number(channel.currencies_from === 'catalog'),
        channel.criteria ? JSON.stringify(channel.criteria) : null
      ]
    );
    for (const localeCode of ownCodes(channel.locale_codes, channel.locales_from)) {
      this.run(
        `INSERT INTO channel_locale (workspace_id, channel_code, locale_code)
         VALUES (?, ?, ?)`,
        [channel.workspace_id, channel.code, localeCode]
      );
    }
    this.replaceTrees(channel.workspace_id, channel.code, channel.category_trees);
    this.replaceCurrenciesAndFields(channel.workspace_id, channel.code, channel);
  }

  async updateChannel(workspaceId: string, code: string, changes: ChannelChanges) {
    const result = this.run(
      `UPDATE channel SET label = ?, catalog_code = ?, syndication_level = ?, content_generation = CASE WHEN ? THEN ? ELSE content_generation END,
         requires_category = COALESCE(?, requires_category),
         locales_from_catalog = ?, currencies_from_catalog = ?,
         criteria = CASE WHEN ? THEN ? ELSE criteria END
       WHERE workspace_id = ? AND code = ?`,
      [
        changes.label,
        changes.catalog_code,
        changes.syndication_level,
        changes.content_generation !== undefined ? 1 : 0,
        changes.content_generation == null ? null : JSON.stringify(changes.content_generation),
        changes.requires_category === undefined ? null : Number(changes.requires_category),
        Number(changes.locales_from === 'catalog'),
        Number(changes.currencies_from === 'catalog'),
        Number(changes.criteria !== undefined),
        changes.criteria ? JSON.stringify(changes.criteria) : null,
        workspaceId,
        code
      ]
    );
    if (result.changes !== 1) return false;
    this.run('DELETE FROM channel_locale WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    for (const localeCode of ownCodes(changes.locale_codes, changes.locales_from)) {
      this.run(
        `INSERT INTO channel_locale (workspace_id, channel_code, locale_code)
         VALUES (?, ?, ?)`,
        [workspaceId, code, localeCode]
      );
    }
    this.replaceTrees(workspaceId, code, changes.category_trees);
    this.replaceCurrenciesAndFields(workspaceId, code, changes);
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
    this.run('DELETE FROM channel_template WHERE workspace_id = ? AND channel_code = ?', [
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

  // A transaction has the only connection that writes, so there is nothing to lock
  async isChannelPaused(workspaceId: string, code: string) {
    return (
      this.get(
        'SELECT 1 FROM channel WHERE workspace_id = ? AND code = ? AND paused_at IS NOT NULL',
        [workspaceId, code]
      ) !== null
    );
  }

  async setChannelPause(
    workspaceId: string,
    code: string,
    pause: Pick<ChannelPause, 'at' | 'by'> | null
  ) {
    const result = this.run(
      `UPDATE channel SET paused_at = ?, paused_by = ?
       WHERE workspace_id = ? AND code = ? AND (paused_at IS NULL) = ?`,
      [pause?.at.toISOString() ?? null, pause?.by ?? null, workspaceId, code, pause ? 1 : 0]
    );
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

  private replaceCurrenciesAndFields(
    workspaceId: string,
    code: string,
    changes: Pick<
      ChannelDb,
      'currency_codes' | 'currencies_from' | 'attribute_mappings' | 'templates'
    >
  ) {
    this.run('DELETE FROM channel_currency WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    for (const currency of ownCodes(changes.currency_codes, changes.currencies_from)) {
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
    for (const mapping of changes.attribute_mappings) {
      this.run(
        `INSERT INTO channel_attribute_mapping
           (workspace_id, channel_code, attribute_id, target_field, transform)
         VALUES (?, ?, ?, ?, ?)`,
        [workspaceId, code, mapping.attribute_id, mapping.target_field, toTransform(mapping)]
      );
    }
    this.run('DELETE FROM channel_template WHERE workspace_id = ? AND channel_code = ?', [
      workspaceId,
      code
    ]);
    for (const { target_field, template, locale_templates, limit } of changes.templates) {
      this.run(
        `INSERT INTO channel_template
           (workspace_id, channel_code, target_field, template, locale_templates, result_limit)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          workspaceId,
          code,
          target_field,
          template,
          JSON.stringify(locale_templates),
          limit ? JSON.stringify(limit) : null
        ]
      );
    }
  }

  private mapChannel(
    row: Record<string, unknown>,
    { links, trees, currencies, mappings, templates }: ChannelLinks
  ): ChannelDb {
    return {
      workspace_id: row['workspace_id'] as string,
      code: row['code'] as string,
      label: row['label'] as string,
      catalog_code: (row['catalog_code'] as string | null) ?? null,
      criteria: JSON.parse((row['criteria'] as string | null) ?? 'null'),
      syndication_level: (row['syndication_level'] as number | null) ?? null,
      requires_category: row['requires_category'] === 1,
      content_generation:
        row['content_generation'] == null ? null : JSON.parse(row['content_generation'] as string),
      locales_from: row['locales_from_catalog'] === 1 ? 'catalog' : 'channel',
      currencies_from: row['currencies_from_catalog'] === 1 ? 'catalog' : 'channel',
      locale_codes: links.filter(link => link.channel_code === row['code']).map(l => l.locale_code),
      category_trees: trees
        .filter(link => link.channel_code === row['code'])
        .map(({ tree_code, role }) => ({ tree_code, role })),
      currency_codes: currencies
        .filter(link => link.channel_code === row['code'])
        .map(link => link.currency_code),
      attribute_mappings: mappings.filter(link => link.channel_code === row['code']).map(toMapping),
      templates: templates.filter(link => link.channel_code === row['code']).map(toTemplate),
      paused:
        row['paused_at'] == null
          ? null
          : {
              at: new Date(row['paused_at'] as string),
              by: row['paused_by'] as string | null,
              by_name: row['paused_by_name'] as string | null
            },
      created_at: new Date(row['created_at'] as string)
    };
  }
}

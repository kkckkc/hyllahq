import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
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

type ChannelRow = Omit<
  ChannelDb,
  | 'locale_codes'
  | 'category_trees'
  | 'currency_codes'
  | 'attribute_mappings'
  | 'templates'
  | 'content_generation'
  | 'paused'
  | 'locales_from'
  | 'currencies_from'
> & {
  locales_from_catalog: boolean;
  currencies_from_catalog: boolean;
  content_generation: string | null;
  paused_at: Date | null;
  paused_by: string | null;
  paused_by_name: string | null;
};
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

const toChannel = (
  {
    paused_at,
    paused_by,
    paused_by_name,
    locales_from_catalog,
    currencies_from_catalog,
    ...row
  }: ChannelRow,
  { links, trees, currencies, mappings, templates }: ChannelLinks
): ChannelDb => ({
  ...row,
  paused: paused_at === null ? null : { at: paused_at, by: paused_by, by_name: paused_by_name },
  content_generation: row.content_generation === null ? null : JSON.parse(row.content_generation),
  locales_from: locales_from_catalog ? 'catalog' : 'channel',
  currencies_from: currencies_from_catalog ? 'catalog' : 'channel',
  locale_codes: links.filter(link => link.channel_code === row.code).map(l => l.locale_code),
  category_trees: trees
    .filter(link => link.channel_code === row.code)
    .map(({ tree_code, role }) => ({ tree_code, role })),
  currency_codes: currencies
    .filter(link => link.channel_code === row.code)
    .map(link => link.currency_code),
  attribute_mappings: mappings.filter(link => link.channel_code === row.code).map(toMapping),
  templates: templates.filter(link => link.channel_code === row.code).map(toTemplate)
});

export class PostgresLocalesDatabase extends PostgresDatabaseBase implements LocalesDatabase {
  private json(criteria: ChannelDb['criteria']) {
    return criteria ? this.sql.json(criteria as postgres.JSONValue) : null;
  }

  async lockLocales(workspaceId: string) {
    const key = JSON.stringify(['hyllahq.locales', workspaceId]);
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`.catch(
      normalizePostgresError
    );
  }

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

  async createLocale(locale: LocaleInput) {
    await this.sql`
      INSERT INTO locale (workspace_id, code, label, fallback_code, enabled, review_translations,
        created_at, is_model_language)
      VALUES (${locale.workspace_id}, ${locale.code}, ${locale.label}, ${locale.fallback_code},
        ${locale.enabled}, ${locale.review_translations ?? false}, ${locale.created_at},
        NOT EXISTS (
          SELECT 1 FROM locale WHERE workspace_id = ${locale.workspace_id} AND is_model_language))
    `.catch(normalizePostgresError);
  }

  async updateLocale(workspaceId: string, code: string, changes: LocaleChanges) {
    const result = await this.sql`
      UPDATE locale SET label = ${changes.label}, fallback_code = ${changes.fallback_code},
        enabled = ${changes.enabled}, review_translations = coalesce(${changes.review_translations ?? null}::boolean, review_translations)
      WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async isLocaleInUse(workspaceId: string, code: string) {
    const rows = await this.sql`
      SELECT 1 AS used WHERE EXISTS (
        SELECT 1 FROM channel_locale WHERE workspace_id = ${workspaceId} AND locale_code = ${code})
      OR EXISTS (
        SELECT 1 FROM catalog_locale WHERE workspace_id = ${workspaceId} AND locale_code = ${code})
      OR EXISTS (
        SELECT 1 FROM locale WHERE workspace_id = ${workspaceId} AND fallback_code = ${code})
      OR EXISTS (
        SELECT 1 FROM value_candidate WHERE workspace_id = ${workspaceId} AND locale = ${code})
      OR EXISTS (
        SELECT 1 FROM member_grant_locale WHERE workspace_id = ${workspaceId} AND locale_code = ${code})
      OR EXISTS (
        SELECT 1 FROM asset_link_alt WHERE workspace_id = ${workspaceId} AND locale = ${code})
      OR EXISTS (
        SELECT 1 FROM asset_locale_file WHERE workspace_id = ${workspaceId} AND locale = ${code})
      OR EXISTS (
        SELECT 1 FROM asset_alt WHERE workspace_id = ${workspaceId} AND locale = ${code})
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async deleteLocale(workspaceId: string, code: string) {
    const result = await this.sql`
      DELETE FROM locale WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async getModelLanguage(workspaceId: string) {
    const rows = await this.sql<{ code: string }[]>`
      SELECT code FROM locale WHERE workspace_id = ${workspaceId} AND is_model_language
    `.catch(normalizePostgresError);
    return rows[0]?.code ?? null;
  }

  async setModelLanguage(workspaceId: string, code: string) {
    const before = await this.getModelLanguage(workspaceId);
    if (before === code) return;
    for (const table of LABELLED_TABLES) {
      const kept =
        before === null
          ? this.sql`labels - ${code}::text`
          : this.sql`(labels - ${code}::text) || jsonb_build_object(${before}::text, label)`;
      await this.sql`
        UPDATE ${this.sql(table)} SET label = labels ->> ${code}::text, labels = ${kept}
        WHERE workspace_id = ${workspaceId} AND labels ->> ${code}::text IS NOT NULL
      `.catch(normalizePostgresError);
    }
    // Cleared first, as there can be only one
    await this.sql`
      UPDATE locale SET is_model_language = FALSE
      WHERE workspace_id = ${workspaceId} AND is_model_language
    `.catch(normalizePostgresError);
    await this.sql`
      UPDATE locale SET is_model_language = TRUE
      WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
  }

  async deleteModelLabels(workspaceId: string, code: string) {
    for (const table of LABELLED_TABLES) {
      await this.sql`
        UPDATE ${this.sql(table)} SET labels = labels - ${code}::text
        WHERE workspace_id = ${workspaceId} AND labels ->> ${code}::text IS NOT NULL
      `.catch(normalizePostgresError);
    }
  }

  async listChannels(workspaceId: string) {
    const rows = await this.sql<ChannelRow[]>`
      SELECT c.*, COALESCE(u.display_name, u.username) AS paused_by_name
      FROM channel c LEFT JOIN app_user u ON u.id = c.paused_by
      WHERE c.workspace_id = ${workspaceId} ORDER BY c.code
    `.catch(normalizePostgresError);
    const links = await this.sql<Link[]>`
      SELECT channel_code, locale_code FROM channel_locale WHERE workspace_id = ${workspaceId}
      UNION ALL
      SELECT c.code, f.locale_code FROM channel c
      JOIN catalog_locale f ON f.workspace_id = c.workspace_id AND f.catalog_code = c.catalog_code
      WHERE c.workspace_id = ${workspaceId} AND c.locales_from_catalog
      ORDER BY locale_code
    `.catch(normalizePostgresError);
    const trees = await this.sql<TreeLink[]>`
      SELECT channel_code, tree_code, role FROM channel_category_tree
      WHERE workspace_id = ${workspaceId} ORDER BY tree_code, role
    `.catch(normalizePostgresError);
    const currencies = await this.sql<CurrencyLink[]>`
      SELECT channel_code, currency_code FROM channel_currency WHERE workspace_id = ${workspaceId}
      UNION ALL
      SELECT c.code, f.currency_code FROM channel c
      JOIN catalog_currency f ON f.workspace_id = c.workspace_id AND f.catalog_code = c.catalog_code
      WHERE c.workspace_id = ${workspaceId} AND c.currencies_from_catalog
      ORDER BY currency_code
    `.catch(normalizePostgresError);
    const mappings = await this.sql<MappingRow[]>`
      SELECT channel_code, attribute_id, target_field, transform FROM channel_attribute_mapping
      WHERE workspace_id = ${workspaceId} ORDER BY target_field
    `.catch(normalizePostgresError);
    const templates = await this.sql<TemplateRow[]>`
      SELECT channel_code, target_field, template, locale_templates, result_limit FROM channel_template
      WHERE workspace_id = ${workspaceId} ORDER BY target_field
    `.catch(normalizePostgresError);
    return rows.map(row => toChannel(row, { links, trees, currencies, mappings, templates }));
  }

  async getChannel(workspaceId: string, code: string) {
    const rows = await this.sql<ChannelRow[]>`
      SELECT c.*, COALESCE(u.display_name, u.username) AS paused_by_name
      FROM channel c LEFT JOIN app_user u ON u.id = c.paused_by
      WHERE c.workspace_id = ${workspaceId} AND c.code = ${code}
    `.catch(normalizePostgresError);
    const row = rows[0];
    if (!row) return null;
    const links = await this.sql<Link[]>`
      SELECT channel_code, locale_code FROM channel_locale WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
      UNION ALL
      SELECT c.code, f.locale_code FROM channel c
      JOIN catalog_locale f ON f.workspace_id = c.workspace_id AND f.catalog_code = c.catalog_code
      WHERE c.workspace_id = ${workspaceId} AND c.locales_from_catalog AND c.code = ${code}
      ORDER BY locale_code
    `.catch(normalizePostgresError);
    const trees = await this.sql<TreeLink[]>`
      SELECT channel_code, tree_code, role FROM channel_category_tree
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code} ORDER BY tree_code, role
    `.catch(normalizePostgresError);
    const currencies = await this.sql<CurrencyLink[]>`
      SELECT channel_code, currency_code FROM channel_currency WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
      UNION ALL
      SELECT c.code, f.currency_code FROM channel c
      JOIN catalog_currency f ON f.workspace_id = c.workspace_id AND f.catalog_code = c.catalog_code
      WHERE c.workspace_id = ${workspaceId} AND c.currencies_from_catalog AND c.code = ${code}
      ORDER BY currency_code
    `.catch(normalizePostgresError);
    const mappings = await this.sql<MappingRow[]>`
      SELECT channel_code, attribute_id, target_field, transform FROM channel_attribute_mapping
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code} ORDER BY target_field
    `.catch(normalizePostgresError);
    const templates = await this.sql<TemplateRow[]>`
      SELECT channel_code, target_field, template, locale_templates, result_limit FROM channel_template
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code} ORDER BY target_field
    `.catch(normalizePostgresError);
    return toChannel(row, { links, trees, currencies, mappings, templates });
  }

  async updateChannel(workspaceId: string, code: string, changes: ChannelChanges) {
    const result = await this.sql`
      UPDATE channel SET label = ${changes.label}, catalog_code = ${changes.catalog_code},
        syndication_level = ${changes.syndication_level},
        content_generation = CASE WHEN ${changes.content_generation !== undefined} THEN ${changes.content_generation == null ? null : JSON.stringify(changes.content_generation)} ELSE content_generation END,
        requires_category = COALESCE(${changes.requires_category ?? null}::boolean, requires_category),
        locales_from_catalog = ${changes.locales_from === 'catalog'},
        currencies_from_catalog = ${changes.currencies_from === 'catalog'},
        criteria = CASE WHEN ${changes.criteria !== undefined} THEN ${this.json(changes.criteria)}::jsonb ELSE criteria END
      WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    if (result.count !== 1) return false;
    await this.sql`
      DELETE FROM channel_locale WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    for (const localeCode of ownCodes(changes.locale_codes, changes.locales_from)) {
      await this.sql`
        INSERT INTO channel_locale (workspace_id, channel_code, locale_code)
        VALUES (${workspaceId}, ${code}, ${localeCode})
      `.catch(normalizePostgresError);
    }
    await this.replaceTrees(workspaceId, code, changes.category_trees);
    await this.replaceCurrenciesAndFields(workspaceId, code, changes);
    return true;
  }

  async isChannelInUse(workspaceId: string, code: string) {
    const rows = await this.sql`
      SELECT 1 AS used WHERE EXISTS (
        SELECT 1 FROM requirement WHERE workspace_id = ${workspaceId} AND channel = ${code})
      OR EXISTS (
        SELECT 1 FROM value_candidate WHERE workspace_id = ${workspaceId} AND channel = ${code})
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async deleteChannel(workspaceId: string, code: string) {
    await this.sql`
      DELETE FROM channel_currency WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM channel_attribute_mapping
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM channel_template WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM channel_locale WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM channel_category_tree
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    const result = await this.sql`
      DELETE FROM channel WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async isChannelPaused(workspaceId: string, code: string) {
    // Shared, so that the deliveries of a channel do not wait for each other
    const rows = await this.sql<{ paused: boolean }[]>`
      SELECT paused_at IS NOT NULL AS paused FROM channel
      WHERE workspace_id = ${workspaceId} AND code = ${code} FOR SHARE
    `.catch(normalizePostgresError);
    return rows[0]?.paused ?? false;
  }

  async setChannelPause(
    workspaceId: string,
    code: string,
    pause: Pick<ChannelPause, 'at' | 'by'> | null
  ) {
    const result = await this.sql`
      UPDATE channel SET paused_at = ${pause?.at ?? null}, paused_by = ${pause?.by ?? null}
      WHERE workspace_id = ${workspaceId} AND code = ${code}
        AND (paused_at IS NULL) = ${pause !== null}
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

  private async replaceTrees(workspaceId: string, code: string, trees: ChannelTreeLink[]) {
    await this.sql`
      DELETE FROM channel_category_tree
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    for (const { tree_code, role } of trees) {
      await this.sql`
        INSERT INTO channel_category_tree (workspace_id, channel_code, tree_code, role)
        VALUES (${workspaceId}, ${code}, ${tree_code}, ${role})
        ON CONFLICT DO NOTHING
      `.catch(normalizePostgresError);
    }
  }

  private async replaceCurrenciesAndFields(
    workspaceId: string,
    code: string,
    changes: Pick<
      ChannelDb,
      'currency_codes' | 'currencies_from' | 'attribute_mappings' | 'templates'
    >
  ) {
    await this.sql`
      DELETE FROM channel_currency WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    for (const currency of ownCodes(changes.currency_codes, changes.currencies_from)) {
      await this.sql`
        INSERT INTO channel_currency (workspace_id, channel_code, currency_code)
        VALUES (${workspaceId}, ${code}, ${currency})
      `.catch(normalizePostgresError);
    }
    await this.sql`
      DELETE FROM channel_attribute_mapping
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    for (const mapping of changes.attribute_mappings) {
      await this.sql`
        INSERT INTO channel_attribute_mapping
          (workspace_id, channel_code, attribute_id, target_field, transform)
        VALUES (${workspaceId}, ${code}, ${mapping.attribute_id}, ${mapping.target_field},
          ${toTransform(mapping)})
      `.catch(normalizePostgresError);
    }
    await this.sql`
      DELETE FROM channel_template WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    for (const { target_field, template, locale_templates, limit } of changes.templates) {
      await this.sql`
        INSERT INTO channel_template
          (workspace_id, channel_code, target_field, template, locale_templates, result_limit)
        VALUES (${workspaceId}, ${code}, ${target_field}, ${template},
          ${JSON.stringify(locale_templates)}, ${limit ? JSON.stringify(limit) : null})
      `.catch(normalizePostgresError);
    }
  }

  async createChannel(channel: ChannelDb) {
    const {
      locale_codes,
      category_trees,
      currency_codes: _currencies,
      attribute_mappings: _mappings,
      templates: _templates,
      criteria,
      content_generation,
      requires_category = false,
      paused: _paused,
      locales_from,
      currencies_from,
      ...row
    } = channel;
    await this
      .sql`INSERT INTO channel ${this.sql({ ...row, criteria: this.json(criteria), requires_category, locales_from_catalog: locales_from === 'catalog', currencies_from_catalog: currencies_from === 'catalog', content_generation: content_generation == null ? null : JSON.stringify(content_generation) })}`.catch(
      normalizePostgresError
    );
    for (const localeCode of ownCodes(locale_codes, locales_from)) {
      await this.sql`
        INSERT INTO channel_locale (workspace_id, channel_code, locale_code)
        VALUES (${channel.workspace_id}, ${channel.code}, ${localeCode})
      `.catch(normalizePostgresError);
    }
    await this.replaceTrees(channel.workspace_id, channel.code, category_trees);
    await this.replaceCurrenciesAndFields(channel.workspace_id, channel.code, channel);
  }
}

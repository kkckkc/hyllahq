import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  ChannelAttributeMapping,
  ChannelDb,
  ChannelTreeLink,
  LocaleDb,
  LocalesDatabase
} from './localesDatabase';

type ChannelRow = Omit<
  ChannelDb,
  'locale_codes' | 'category_trees' | 'currency_codes' | 'attribute_mappings'
>;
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

const toChannel = (
  row: ChannelRow,
  { links, trees, currencies, mappings }: ChannelLinks
): ChannelDb => ({
  ...row,
  locale_codes: links.filter(link => link.channel_code === row.code).map(l => l.locale_code),
  category_trees: trees
    .filter(link => link.channel_code === row.code)
    .map(({ tree_code, role }) => ({ tree_code, role })),
  currency_codes: currencies
    .filter(link => link.channel_code === row.code)
    .map(link => link.currency_code),
  attribute_mappings: mappings
    .filter(link => link.channel_code === row.code)
    .map(({ attribute_id, target_field }) => ({ attribute_id, target_field }))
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
    changes: Pick<LocaleDb, 'label' | 'fallback_code' | 'enabled'>
  ) {
    const result = await this.sql`
      UPDATE locale SET label = ${changes.label}, fallback_code = ${changes.fallback_code},
        enabled = ${changes.enabled}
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
      OR EXISTS (
        SELECT 1 FROM member_grant_locale WHERE workspace_id = ${workspaceId} AND locale_code = ${code})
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
    const trees = await this.sql<TreeLink[]>`
      SELECT channel_code, tree_code, role FROM channel_category_tree
      WHERE workspace_id = ${workspaceId} ORDER BY tree_code, role
    `.catch(normalizePostgresError);
    const currencies = await this.sql<CurrencyLink[]>`
      SELECT channel_code, currency_code FROM channel_currency
      WHERE workspace_id = ${workspaceId} ORDER BY currency_code
    `.catch(normalizePostgresError);
    const mappings = await this.sql<MappingLink[]>`
      SELECT channel_code, attribute_id, target_field FROM channel_attribute_mapping
      WHERE workspace_id = ${workspaceId} ORDER BY target_field
    `.catch(normalizePostgresError);
    return rows.map(row => toChannel(row, { links, trees, currencies, mappings }));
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
    const trees = await this.sql<TreeLink[]>`
      SELECT channel_code, tree_code, role FROM channel_category_tree
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code} ORDER BY tree_code, role
    `.catch(normalizePostgresError);
    const currencies = await this.sql<CurrencyLink[]>`
      SELECT channel_code, currency_code FROM channel_currency
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code} ORDER BY currency_code
    `.catch(normalizePostgresError);
    const mappings = await this.sql<MappingLink[]>`
      SELECT channel_code, attribute_id, target_field FROM channel_attribute_mapping
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code} ORDER BY target_field
    `.catch(normalizePostgresError);
    return toChannel(row, { links, trees, currencies, mappings });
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
    const result = await this.sql`
      UPDATE channel SET label = ${changes.label}, catalog_code = ${changes.catalog_code},
        syndication_level = ${changes.syndication_level}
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
    await this.replaceTrees(workspaceId, code, changes.category_trees);
    await this.replaceCurrenciesAndMappings(workspaceId, code, changes);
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

  private async replaceCurrenciesAndMappings(
    workspaceId: string,
    code: string,
    changes: Pick<ChannelDb, 'currency_codes' | 'attribute_mappings'>
  ) {
    await this.sql`
      DELETE FROM channel_currency WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    for (const currency of new Set(changes.currency_codes)) {
      await this.sql`
        INSERT INTO channel_currency (workspace_id, channel_code, currency_code)
        VALUES (${workspaceId}, ${code}, ${currency})
      `.catch(normalizePostgresError);
    }
    await this.sql`
      DELETE FROM channel_attribute_mapping
      WHERE workspace_id = ${workspaceId} AND channel_code = ${code}
    `.catch(normalizePostgresError);
    for (const { attribute_id, target_field } of changes.attribute_mappings) {
      await this.sql`
        INSERT INTO channel_attribute_mapping (workspace_id, channel_code, attribute_id, target_field)
        VALUES (${workspaceId}, ${code}, ${attribute_id}, ${target_field})
      `.catch(normalizePostgresError);
    }
  }

  async createChannel(channel: ChannelDb) {
    const {
      locale_codes,
      category_trees,
      currency_codes: _currencies,
      attribute_mappings: _mappings,
      ...row
    } = channel;
    await this.sql`INSERT INTO channel ${this.sql(row)}`.catch(normalizePostgresError);
    for (const localeCode of new Set(locale_codes)) {
      await this.sql`
        INSERT INTO channel_locale (workspace_id, channel_code, locale_code)
        VALUES (${channel.workspace_id}, ${channel.code}, ${localeCode})
      `.catch(normalizePostgresError);
    }
    await this.replaceTrees(channel.workspace_id, channel.code, category_trees);
    await this.replaceCurrenciesAndMappings(channel.workspace_id, channel.code, channel);
  }
}

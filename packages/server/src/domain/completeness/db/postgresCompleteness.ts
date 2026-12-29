import { isLeftOut } from '../../channels/db/postgresChannelConditions';
import { memberOfCatalogs } from '../../catalogs/db/postgresCatalogMembership';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  CatalogReadinessRow,
  ChannelValidityRow,
  CompletenessCategoryRow,
  CompletenessDatabase,
  CompletenessFamilyRow,
  CompletenessOverviewFilter,
  CompletenessOverviewRow,
  CompletenessRow
} from './completenessDatabase';

export class PostgresCompletenessDatabase
  extends PostgresDatabaseBase
  implements CompletenessDatabase
{
  async replaceForEntity(workspaceId: string, entityId: string, rows: CompletenessRow[]) {
    await this.sql`
      DELETE FROM completeness WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
    for (const row of rows) {
      await this.sql`
        INSERT INTO completeness (workspace_id, entity_id, channel, locale, required, filled, missing)
        VALUES (${workspaceId}, ${entityId}, ${row.channel}, ${row.locale}, ${row.required},
          ${row.filled}, ${JSON.stringify(row.missing)})
      `.catch(normalizePostgresError);
    }
  }

  async listForEntity(workspaceId: string, entityId: string) {
    const rows = await this.sql<(Omit<CompletenessRow, 'missing'> & { missing: string })[]>`
      SELECT channel, locale, required, filled, missing FROM completeness
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
      ORDER BY channel, locale
    `.catch(normalizePostgresError);
    return rows.map(row => ({
      ...row,
      missing: JSON.parse(row.missing) as string[]
    }));
  }

  async overview(workspaceId: string, filter: CompletenessOverviewFilter) {
    return this.totals(workspaceId, filter, 'none');
  }

  async overviewByFamily(workspaceId: string, filter: CompletenessOverviewFilter) {
    return (await this.totals(workspaceId, filter, 'family')) as CompletenessFamilyRow[];
  }

  async overviewByCategory(workspaceId: string, filter: CompletenessOverviewFilter) {
    return (await this.totals(workspaceId, filter, 'category')) as CompletenessCategoryRow[];
  }

  /** Totals per channel and locale, and per family or category when asked. */
  private async totals(
    workspaceId: string,
    filter: CompletenessOverviewFilter,
    split: 'none' | 'family' | 'category'
  ) {
    const family =
      split === 'family'
        ? this.sql`e.entity_type_id, e.family_id,`
        : split === 'category'
          ? this.sql`e.entity_type_id, p.category_id,`
          : this.sql``;
    // Each record is placed in its categories and in every category above them
    const placed =
      split === 'category'
        ? this.sql`WITH RECURSIVE placed(entity_id, category_id) AS (
            SELECT ec.entity_id, ec.category_id FROM entity_category ec
              WHERE ec.workspace_id = ${workspaceId}
            UNION SELECT p.entity_id, k.parent_id FROM placed p
              JOIN category k ON k.workspace_id = ${workspaceId} AND k.id = p.category_id
              WHERE k.parent_id IS NOT NULL)`
        : this.sql``;
    const join =
      split === 'category' ? this.sql`JOIN placed p ON p.entity_id = c.entity_id` : this.sql``;
    const sent = (await this.narrowedChannels(workspaceId)).reduce(
      (all, { code, catalog_code }) => this.sql`${all} AND (c.channel <> ${code} OR (
        NOT ${isLeftOut(this.sql, workspaceId, code, this.sql`e.id`)}
        ${this.inCatalogs(workspaceId, catalog_code === null ? undefined : [catalog_code])}))`,
      this.sql``
    );
    const rows = await this.sql<
      (CompletenessOverviewRow & Partial<CompletenessFamilyRow & CompletenessCategoryRow>)[]
    >`
      ${placed}
      SELECT ${family} c.channel, c.locale, COUNT(*)::int AS entities,
             SUM(CASE WHEN c.filled >= c.required THEN 1 ELSE 0 END)::int AS complete,
             SUM(c.required)::int AS required, SUM(c.filled)::int AS filled
      FROM completeness c
      JOIN entity e ON e.workspace_id = c.workspace_id AND e.id = c.entity_id
      ${join}
      WHERE c.workspace_id = ${workspaceId} AND e.status <> 'archived'
        ${
          filter.entity_type_id === undefined
            ? this.sql``
            : this.sql`AND e.entity_type_id = ${filter.entity_type_id}`
        }
        ${filter.family_id === undefined ? this.sql`` : this.sql`AND e.family_id = ${filter.family_id}`}
        ${this.inCatalogs(workspaceId, filter.in_catalogs)}
        ${sent}
      GROUP BY ${family} c.channel, c.locale ORDER BY ${family} c.channel, c.locale
    `.catch(normalizePostgresError);
    return [...rows];
  }

  private async narrowedChannels(workspaceId: string) {
    return await this.sql<{ code: string; catalog_code: string | null }[]>`
      SELECT code, catalog_code FROM channel
      WHERE workspace_id = ${workspaceId} AND criteria IS NOT NULL
    `.catch(normalizePostgresError);
  }

  /** The records of the catalogs and their variants, worked out once rather than per record. */
  private inCatalogs(workspaceId: string, catalogs: readonly string[] | undefined) {
    return catalogs === undefined
      ? this.sql``
      : this.sql`AND ${memberOfCatalogs(this.sql, workspaceId, this.sql`e.id`, catalogs)}`;
  }

  async channelValidity(
    workspaceId: string,
    channels: readonly { code: string; catalog_code: string | null }[],
    filter: Pick<CompletenessOverviewFilter, 'in_catalogs'>
  ) {
    const rows: ChannelValidityRow[] = [];
    for (const channel of channels) {
      const [row] = await this.sql<Omit<ChannelValidityRow, 'channel'>[]>`
        SELECT COUNT(*)::int AS records,
               COALESCE(SUM(CASE WHEN NOT incomplete AND NOT rejected THEN 1 ELSE 0 END), 0)::int
                 AS valid,
               COALESCE(SUM(CASE WHEN rejected THEN 1 ELSE 0 END), 0)::int AS rejected
        FROM (
          SELECT BOOL_OR(c.filled < c.required) AS incomplete,
                 EXISTS (SELECT 1 FROM channel_rejection r
                         WHERE r.workspace_id = ${workspaceId} AND r.entity_id = e.id
                           AND r.channel_code = ${channel.code}) AS rejected
          FROM completeness c
          JOIN entity e ON e.workspace_id = c.workspace_id AND e.id = c.entity_id
          WHERE c.workspace_id = ${workspaceId} AND c.channel = ${channel.code}
            AND e.status <> 'archived'
            ${this.inCatalogs(
              workspaceId,
              channel.catalog_code === null ? undefined : [channel.catalog_code]
            )}
            ${this.inCatalogs(workspaceId, filter.in_catalogs)}
            AND NOT ${isLeftOut(this.sql, workspaceId, channel.code, this.sql`e.id`)}
          GROUP BY e.id
        ) scored
      `.catch(normalizePostgresError);
      if (row) rows.push({ channel: channel.code, ...row });
    }
    return rows;
  }

  async catalogReadiness(
    workspaceId: string,
    channels: readonly string[],
    within: readonly (readonly string[])[]
  ) {
    const inEach = within.reduce(
      (joined, catalogs) => this.sql`${joined} ${this.inCatalogs(workspaceId, catalogs)}`,
      this.sql``
    );
    const sent = channels.reduce(
      (all, code) => this.sql`${all} AND (c.channel <> ${code}
        OR NOT ${isLeftOut(this.sql, workspaceId, code, this.sql`e.id`)})`,
      this.sql``
    );
    return await this.sql<CatalogReadinessRow[]>`
      SELECT c.channel, c.locale, e.entity_type_id, COUNT(*)::int AS records,
             COUNT(*) FILTER (WHERE c.filled >= c.required)::int AS complete,
             COUNT(*) FILTER (WHERE c.filled < c.required AND e.parent_id IS NULL)::int
               AS incomplete_products
      FROM completeness c
      JOIN entity e ON e.workspace_id = c.workspace_id AND e.id = c.entity_id
      WHERE c.workspace_id = ${workspaceId} AND c.channel = ANY(${[...channels]}::text[])
        AND e.status <> 'archived' ${inEach}
        ${sent}
      GROUP BY c.channel, c.locale, e.entity_type_id
      ORDER BY c.channel, c.locale, e.entity_type_id
    `.catch(normalizePostgresError);
  }

  async deleteAll(workspaceId: string) {
    await this.sql`DELETE FROM completeness WHERE workspace_id = ${workspaceId}`.catch(
      normalizePostgresError
    );
  }
}

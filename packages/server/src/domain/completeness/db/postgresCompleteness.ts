import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  ChannelValidityRow,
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
    return this.totals(workspaceId, filter, false);
  }

  async overviewByFamily(workspaceId: string, filter: CompletenessOverviewFilter) {
    return (await this.totals(workspaceId, filter, true)) as CompletenessFamilyRow[];
  }

  /** Totals per channel and locale, and per family when asked. */
  private async totals(workspaceId: string, filter: CompletenessOverviewFilter, byFamily: boolean) {
    const family = byFamily ? this.sql`e.entity_type_id, e.family_id,` : this.sql``;
    const rows = await this.sql<(CompletenessOverviewRow & Partial<CompletenessFamilyRow>)[]>`
      SELECT ${family} c.channel, c.locale, COUNT(*)::int AS entities,
             SUM(CASE WHEN c.filled >= c.required THEN 1 ELSE 0 END)::int AS complete,
             SUM(c.required)::int AS required, SUM(c.filled)::int AS filled
      FROM completeness c
      JOIN entity e ON e.workspace_id = c.workspace_id AND e.id = c.entity_id
      WHERE c.workspace_id = ${workspaceId} AND e.status <> 'archived'
        ${
          filter.entity_type_id === undefined
            ? this.sql``
            : this.sql`AND e.entity_type_id = ${filter.entity_type_id}`
        }
        ${filter.family_id === undefined ? this.sql`` : this.sql`AND e.family_id = ${filter.family_id}`}
        ${this.inCatalogs(workspaceId, filter.in_catalogs)}
      GROUP BY ${family} c.channel, c.locale ORDER BY ${family} c.channel, c.locale
    `.catch(normalizePostgresError);
    return [...rows];
  }

  /** The records of the catalogs and their variants, worked out once rather than per record. */
  private inCatalogs(workspaceId: string, catalogs: readonly string[] | undefined) {
    return catalogs === undefined
      ? this.sql``
      : this.sql`AND e.id IN (WITH RECURSIVE d(id) AS (
          SELECT ce.entity_id FROM catalog_entity ce
            WHERE ce.workspace_id = ${workspaceId} AND ce.catalog_code = ANY(${[...catalogs]}::text[])
          UNION SELECT c.id FROM d JOIN entity c ON c.parent_id = d.id
            WHERE c.workspace_id = ${workspaceId}) SELECT id FROM d)`;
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
          GROUP BY e.id
        ) scored
      `.catch(normalizePostgresError);
      if (row) rows.push({ channel: channel.code, ...row });
    }
    return rows;
  }

  async deleteAll(workspaceId: string) {
    await this.sql`DELETE FROM completeness WHERE workspace_id = ${workspaceId}`.catch(
      normalizePostgresError
    );
  }
}

import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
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
        ${
          filter.in_catalogs === undefined
            ? this.sql``
            : this.sql`AND EXISTS (SELECT 1 FROM catalog_entity ce
          WHERE ce.workspace_id = e.workspace_id
            AND ce.catalog_code = ANY(${[...filter.in_catalogs]}::text[])
            AND ce.entity_id IN (WITH RECURSIVE a(id, parent_id) AS (
              SELECT x.id, x.parent_id FROM entity x
                WHERE x.workspace_id = e.workspace_id AND x.id = e.id
              UNION SELECT p.id, p.parent_id FROM entity p JOIN a ON p.id = a.parent_id
                WHERE p.workspace_id = e.workspace_id) SELECT id FROM a))`
        }
      GROUP BY ${family} c.channel, c.locale ORDER BY ${family} c.channel, c.locale
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async deleteAll(workspaceId: string) {
    await this.sql`DELETE FROM completeness WHERE workspace_id = ${workspaceId}`.catch(
      normalizePostgresError
    );
  }
}

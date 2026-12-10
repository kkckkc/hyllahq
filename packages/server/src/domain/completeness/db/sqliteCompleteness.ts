import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  CompletenessDatabase,
  CompletenessFamilyRow,
  CompletenessOverviewFilter,
  CompletenessOverviewRow,
  CompletenessRow
} from './completenessDatabase';

export class SqliteCompletenessDatabase extends SqliteDatabaseBase implements CompletenessDatabase {
  async replaceForEntity(workspaceId: string, entityId: string, rows: CompletenessRow[]) {
    this.run('DELETE FROM completeness WHERE workspace_id = ? AND entity_id = ?', [
      workspaceId,
      entityId
    ]);
    for (const row of rows) {
      this.run(
        `INSERT INTO completeness
           (workspace_id, entity_id, channel, locale, required, filled, missing)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          workspaceId,
          entityId,
          row.channel,
          row.locale,
          row.required,
          row.filled,
          JSON.stringify(row.missing)
        ]
      );
    }
  }

  async listForEntity(workspaceId: string, entityId: string) {
    return this.all<CompletenessRow>(
      `SELECT channel, locale, required, filled, missing FROM completeness
       WHERE workspace_id = ? AND entity_id = ? ORDER BY channel, locale`,
      [workspaceId, entityId],
      row => ({
        channel: row['channel'] as string,
        locale: row['locale'] as string,
        required: row['required'] as number,
        filled: row['filled'] as number,
        missing: JSON.parse(row['missing'] as string) as string[]
      })
    );
  }

  async overview(workspaceId: string, filter: CompletenessOverviewFilter) {
    return this.totals(workspaceId, filter, false);
  }

  async overviewByFamily(workspaceId: string, filter: CompletenessOverviewFilter) {
    return this.totals(workspaceId, filter, true) as CompletenessFamilyRow[];
  }

  /** Totals per channel and locale, and per family when asked. */
  private totals(workspaceId: string, filter: CompletenessOverviewFilter, byFamily: boolean) {
    const conditions = ["e.status <> 'archived'"];
    const params: unknown[] = [workspaceId];
    if (filter.entity_type_id !== undefined) {
      conditions.push('e.entity_type_id = ?');
      params.push(filter.entity_type_id);
    }
    if (filter.family_id !== undefined) {
      conditions.push('e.family_id = ?');
      params.push(filter.family_id);
    }
    if (filter.in_catalogs !== undefined) {
      conditions.push(`EXISTS (SELECT 1 FROM catalog_entity ce
        WHERE ce.workspace_id = e.workspace_id
          AND ce.catalog_code IN (SELECT value FROM json_each(?))
          AND ce.entity_id IN (WITH RECURSIVE a(id, parent_id) AS (
            SELECT x.id, x.parent_id FROM entity x
              WHERE x.workspace_id = e.workspace_id AND x.id = e.id
            UNION SELECT p.id, p.parent_id FROM entity p JOIN a ON p.id = a.parent_id
              WHERE p.workspace_id = e.workspace_id) SELECT id FROM a))`);
      params.push(JSON.stringify(filter.in_catalogs));
    }
    const family = byFamily ? 'e.entity_type_id, e.family_id, ' : '';
    return this.all<CompletenessOverviewRow & Partial<CompletenessFamilyRow>>(
      `SELECT ${family}c.channel, c.locale, COUNT(*) AS entities,
              SUM(CASE WHEN c.filled >= c.required THEN 1 ELSE 0 END) AS complete,
              SUM(c.required) AS required, SUM(c.filled) AS filled
       FROM completeness c
       JOIN entity e ON e.workspace_id = c.workspace_id AND e.id = c.entity_id
       WHERE c.workspace_id = ? AND ${conditions.join(' AND ')}
       GROUP BY ${family}c.channel, c.locale ORDER BY ${family}c.channel, c.locale`,
      params,
      row => ({
        ...(byFamily
          ? {
              entity_type_id: row['entity_type_id'] as string,
              family_id: row['family_id'] as string
            }
          : {}),
        channel: row['channel'] as string,
        locale: row['locale'] as string,
        entities: Number(row['entities']),
        complete: Number(row['complete']),
        required: Number(row['required']),
        filled: Number(row['filled'])
      })
    );
  }

  async deleteAll(workspaceId: string) {
    this.run('DELETE FROM completeness WHERE workspace_id = ?', [workspaceId]);
  }
}

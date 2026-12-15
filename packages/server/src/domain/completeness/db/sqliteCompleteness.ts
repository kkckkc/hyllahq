import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  ChannelValidityRow,
  CompletenessDatabase,
  CompletenessFamilyRow,
  CompletenessOverviewFilter,
  CompletenessOverviewRow,
  CompletenessRow
} from './completenessDatabase';

/**
 * The records of the catalogs and their variants, worked out once rather than per record. CROSS JOIN
 * finds the variants by their parent.
 */
const IN_CATALOGS = `e.id IN (WITH RECURSIVE d(id) AS (
  SELECT ce.entity_id FROM catalog_entity ce
    WHERE ce.workspace_id = ? AND ce.catalog_code IN (SELECT value FROM json_each(?))
  UNION SELECT c.id FROM d CROSS JOIN entity c
    WHERE c.parent_id = d.id AND c.workspace_id = ?) SELECT id FROM d)`;

const inCatalogsParams = (workspaceId: string, catalogs: readonly string[]) => [
  workspaceId,
  JSON.stringify(catalogs),
  workspaceId
];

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
      conditions.push(IN_CATALOGS);
      params.push(...inCatalogsParams(workspaceId, filter.in_catalogs));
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

  async channelValidity(
    workspaceId: string,
    channels: readonly { code: string; catalog_code: string | null }[],
    filter: Pick<CompletenessOverviewFilter, 'in_catalogs'>
  ) {
    const rows: ChannelValidityRow[] = [];
    for (const channel of channels) {
      const conditions = ["e.status <> 'archived'"];
      const params: unknown[] = [workspaceId, workspaceId, channel.code];
      for (const catalogs of [
        channel.catalog_code === null ? undefined : [channel.catalog_code],
        filter.in_catalogs
      ]) {
        if (catalogs === undefined) continue;
        conditions.push(IN_CATALOGS);
        params.push(...inCatalogsParams(workspaceId, catalogs));
      }
      const row = this.get(
        `SELECT COUNT(*) AS records,
                COALESCE(SUM(CASE WHEN incomplete = 0 AND rejected = 0 THEN 1 ELSE 0 END), 0) AS valid,
                COALESCE(SUM(rejected), 0) AS rejected
         FROM (
           SELECT MAX(CASE WHEN c.filled < c.required THEN 1 ELSE 0 END) AS incomplete,
                  EXISTS (SELECT 1 FROM channel_rejection r
                          WHERE r.workspace_id = ? AND r.entity_id = e.id
                            AND r.channel_code = c.channel) AS rejected
           FROM completeness c
           JOIN entity e ON e.workspace_id = c.workspace_id AND e.id = c.entity_id
           WHERE c.workspace_id = ? AND c.channel = ? AND ${conditions.join(' AND ')}
           GROUP BY e.id, c.channel
         )`,
        params,
        result => ({
          channel: channel.code,
          records: Number(result['records']),
          valid: Number(result['valid']),
          rejected: Number(result['rejected'])
        })
      );
      if (row) rows.push(row);
    }
    return rows;
  }

  async deleteAll(workspaceId: string) {
    this.run('DELETE FROM completeness WHERE workspace_id = ?', [workspaceId]);
  }
}

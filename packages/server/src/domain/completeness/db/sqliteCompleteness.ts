import { catalogMembers } from '../../catalogs/db/sqliteCatalogMembership';
import { leftOutSql } from '../../channels/db/sqliteChannelConditions';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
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

/** The records of the catalogs and their variants; takes their ids from `catalogMembers`. */
const IN_CATALOGS = 'e.id IN (SELECT value FROM json_each(?))';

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
    return this.totals(workspaceId, filter, 'none');
  }

  async overviewByFamily(workspaceId: string, filter: CompletenessOverviewFilter) {
    return this.totals(workspaceId, filter, 'family') as CompletenessFamilyRow[];
  }

  async overviewByCategory(workspaceId: string, filter: CompletenessOverviewFilter) {
    return this.totals(workspaceId, filter, 'category') as CompletenessCategoryRow[];
  }

  private narrowedChannels(workspaceId: string) {
    return this.all(
      'SELECT code, catalog_code FROM channel WHERE workspace_id = ? AND criteria IS NOT NULL',
      [workspaceId],
      row => ({ code: row['code'] as string, catalog_code: row['catalog_code'] as string | null })
    );
  }

  /** Totals per channel and locale, and per family or category when asked. */
  private totals(
    workspaceId: string,
    filter: CompletenessOverviewFilter,
    split: 'none' | 'family' | 'category'
  ) {
    const byFamily = split === 'family';
    const byCategory = split === 'category';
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
      params.push(catalogMembers(this.db, workspaceId, filter.in_catalogs));
    }
    for (const { code, catalog_code } of this.narrowedChannels(workspaceId)) {
      const sent = [`NOT ${leftOutSql('c.workspace_id', 'c.channel', 'e.id')}`];
      params.push(code);
      if (catalog_code !== null) {
        sent.push(IN_CATALOGS);
        params.push(catalogMembers(this.db, workspaceId, [catalog_code]));
      }
      conditions.push(`(c.channel <> ? OR (${sent.join(' AND ')}))`);
    }
    const family = byFamily
      ? 'e.entity_type_id, e.family_id, '
      : byCategory
        ? 'e.entity_type_id, p.category_id, '
        : '';
    // Each record is placed in its categories and in every category above them
    const placed = byCategory
      ? `WITH RECURSIVE placed(entity_id, category_id) AS (
           SELECT ec.entity_id, ec.category_id FROM entity_category ec WHERE ec.workspace_id = ?
           UNION SELECT p.entity_id, k.parent_id FROM placed p
             JOIN category k ON k.workspace_id = ? AND k.id = p.category_id
             WHERE k.parent_id IS NOT NULL)`
      : '';
    const join = byCategory ? 'JOIN placed p ON p.entity_id = c.entity_id' : '';
    if (byCategory) params.unshift(workspaceId, workspaceId);
    return this.all<
      CompletenessOverviewRow & Partial<CompletenessFamilyRow & CompletenessCategoryRow>
    >(
      `${placed} SELECT ${family}c.channel, c.locale, COUNT(*) AS entities,
              SUM(CASE WHEN c.filled >= c.required THEN 1 ELSE 0 END) AS complete,
              SUM(c.required) AS required, SUM(c.filled) AS filled
       FROM completeness c
       JOIN entity e ON e.workspace_id = c.workspace_id AND e.id = c.entity_id
       ${join}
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
        ...(byCategory
          ? {
              entity_type_id: row['entity_type_id'] as string,
              category_id: row['category_id'] as string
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
        params.push(catalogMembers(this.db, workspaceId, catalogs));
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
             AND NOT ${leftOutSql('c.workspace_id', 'c.channel', 'e.id')}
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

  async catalogReadiness(
    workspaceId: string,
    channels: readonly string[],
    within: readonly (readonly string[])[]
  ) {
    return this.all<CatalogReadinessRow>(
      `SELECT c.channel, c.locale, e.entity_type_id, COUNT(*) AS records,
              SUM(c.filled >= c.required) AS complete,
              SUM(c.filled < c.required AND e.parent_id IS NULL) AS incomplete_products
       FROM completeness c
       JOIN entity e ON e.workspace_id = c.workspace_id AND e.id = c.entity_id
       WHERE c.workspace_id = ? AND c.channel IN (SELECT value FROM json_each(?))
         AND e.status <> 'archived' ${within.map(() => `AND ${IN_CATALOGS}`).join(' ')}
         AND NOT ${leftOutSql('c.workspace_id', 'c.channel', 'e.id')}
       GROUP BY c.channel, c.locale, e.entity_type_id
       ORDER BY c.channel, c.locale, e.entity_type_id`,
      [
        workspaceId,
        JSON.stringify(channels),
        ...within.map(catalogs => catalogMembers(this.db, workspaceId, catalogs))
      ],
      row => ({
        channel: row['channel'] as string,
        locale: row['locale'] as string,
        entity_type_id: row['entity_type_id'] as string,
        records: Number(row['records']),
        complete: Number(row['complete']),
        incomplete_products: Number(row['incomplete_products'])
      })
    );
  }

  async deleteAll(workspaceId: string) {
    this.run('DELETE FROM completeness WHERE workspace_id = ?', [workspaceId]);
  }
}

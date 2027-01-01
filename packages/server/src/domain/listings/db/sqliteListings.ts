import { inCatalogsSql } from '../../catalogs/db/sqliteCatalogMembership';
import { leftOutSql } from '../../channels/db/sqliteChannelConditions';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import {
  type ArchiveDb,
  type ArchiveDetails,
  DEFAULT_DELETE_AFTER_MONTHS,
  type ListedAssets,
  type ListedLinks,
  type ListingDb,
  type ListingsDatabase,
  type SentRow
} from './listingsDatabase';

const toListing = (row: Record<string, unknown>): ListingDb => ({
  target_id: row['target_id'] as string,
  entity_id: row['entity_id'] as string,
  root_id: row['root_id'] as string,
  row: JSON.parse(row['sent_row'] as string) as ListingDb['row'],
  run_id: row['run_id'] as string,
  release_id: row['release_id'] as string | null,
  history_sequence: row['history_sequence'] as number | null,
  layout: row['layout'] as string | null,
  listed_at: new Date(row['listed_at'] as string),
  delisted_at: row['delisted_at'] === null ? null : new Date(row['delisted_at'] as string)
});

export class SqliteListingsDatabase extends SqliteDatabaseBase implements ListingsDatabase {
  async record(
    workspaceId: string,
    targetId: string,
    rows: readonly SentRow[],
    runId: string,
    releaseId: string | null,
    at: Date
  ) {
    for (const row of rows) {
      this.run(
        `INSERT INTO channel_listing (workspace_id, target_id, entity_id, root_id, sent_row, run_id,
           release_id, history_sequence, layout, listed_at, delisted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT (target_id, entity_id) DO UPDATE SET root_id = excluded.root_id,
           sent_row = excluded.sent_row, run_id = excluded.run_id,
           release_id = excluded.release_id, history_sequence = excluded.history_sequence,
           layout = excluded.layout, listed_at = excluded.listed_at, delisted_at = NULL, unmatched = 0`,
        [
          workspaceId,
          targetId,
          row.entity_id,
          row.root_id,
          JSON.stringify(row.row),
          runId,
          releaseId,
          row.history_sequence,
          row.layout ?? null,
          at.toISOString()
        ]
      );
    }
  }

  async delist(targetId: string, entityIds: readonly string[], at: Date) {
    this.run(
      `UPDATE channel_listing SET delisted_at = ?
       WHERE target_id = ? AND delisted_at IS NULL
         AND entity_id IN (SELECT value FROM json_each(?))`,
      [at.toISOString(), targetId, JSON.stringify(entityIds)]
    );
  }

  async listed(targetId: string, rootIds?: readonly string[]) {
    return this.all(
      `SELECT * FROM channel_listing WHERE target_id = ? AND delisted_at IS NULL
         ${rootIds === undefined ? '' : 'AND root_id IN (SELECT value FROM json_each(?))'}
       ORDER BY entity_id`,
      [targetId, ...(rootIds === undefined ? [] : [JSON.stringify(rootIds)])],
      toListing
    );
  }

  async listedLinks(targetId: string) {
    return this.all(
      `SELECT entity_id, root_id, json_extract(sent_row, '$.links') AS links FROM channel_listing
       WHERE target_id = ? AND delisted_at IS NULL AND json_type(sent_row, '$.links') = 'object'
       ORDER BY entity_id`,
      [targetId],
      row => ({
        entity_id: row['entity_id'] as string,
        root_id: row['root_id'] as string,
        links: JSON.parse(row['links'] as string) as ListedLinks['links']
      })
    );
  }

  async listedAssets(targetId: string) {
    return this.all(
      `SELECT entity_id, root_id, json_extract(sent_row, '$.assets') AS assets FROM channel_listing
       WHERE target_id = ? AND delisted_at IS NULL ORDER BY entity_id`,
      [targetId],
      row => ({
        entity_id: row['entity_id'] as string,
        root_id: row['root_id'] as string,
        assets:
          row['assets'] === null
            ? null
            : (JSON.parse(row['assets'] as string) as ListedAssets['assets'])
      })
    );
  }

  async markUnmatched(targetId: string, matchingRoots: readonly string[] | null) {
    if (matchingRoots === null) {
      this.run('UPDATE channel_listing SET unmatched = 0 WHERE target_id = ? AND unmatched = 1', [
        targetId
      ]);
      return;
    }
    this.run(
      `UPDATE channel_listing SET unmatched = root_id NOT IN (SELECT value FROM json_each(?))
       WHERE target_id = ? AND delisted_at IS NULL`,
      [JSON.stringify(matchingRoots), targetId]
    );
  }

  async markForRemoval(targetId: string, entityIds: readonly string[]) {
    this.run(
      `UPDATE channel_listing SET unmatched = 1
       WHERE target_id = ? AND delisted_at IS NULL
         AND entity_id IN (SELECT value FROM json_each(?))`,
      [targetId, JSON.stringify(entityIds)]
    );
  }

  async changeLayout(targetId: string, from: string, to: string | null) {
    this.run('UPDATE channel_listing SET layout = ? WHERE target_id = ? AND layout = ?', [
      to,
      targetId,
      from
    ]);
  }

  async pending(workspaceId: string, targetId: string) {
    return this.all(
      `WITH RECURSIVE archived (id) AS (
         SELECT id FROM entity WHERE workspace_id = ? AND status = 'archived'
         UNION SELECT e.id FROM entity e JOIN archived a ON e.parent_id = a.id WHERE e.workspace_id = ?
       )
       SELECT l.* FROM channel_listing l
       WHERE l.workspace_id = ? AND l.target_id = ? AND l.delisted_at IS NULL
         AND (l.unmatched = 1 OR l.entity_id IN (SELECT id FROM archived)
           OR NOT EXISTS (SELECT 1 FROM entity e WHERE e.workspace_id = l.workspace_id AND e.id = l.entity_id)
          OR EXISTS (
            SELECT 1 FROM delivery_target t JOIN channel c ON c.workspace_id = t.workspace_id AND c.code = t.channel_code
            WHERE t.id = l.target_id AND t.workspace_id = l.workspace_id AND c.catalog_code IS NOT NULL
              AND NOT ${inCatalogsSql('l.workspace_id', 'l.entity_id', '(SELECT c.catalog_code AS value)')})
          OR EXISTS (
            SELECT 1 FROM delivery_target t WHERE t.id = l.target_id AND t.workspace_id = l.workspace_id
              AND ${leftOutSql('l.workspace_id', 't.channel_code', 'l.entity_id')}))
       ORDER BY l.entity_id`,
      [workspaceId, workspaceId, workspaceId, targetId],
      toListing
    );
  }

  async listingsOf(workspaceId: string, ids: readonly string[]) {
    const list = JSON.stringify(ids);
    return this.all(
      `SELECT * FROM channel_listing WHERE workspace_id = ?
         AND (entity_id IN (SELECT value FROM json_each(?))
           OR root_id IN (SELECT value FROM json_each(?)))
       ORDER BY target_id, entity_id`,
      [workspaceId, list, list],
      toListing
    );
  }

  async getArchives(workspaceId: string, ids: readonly string[]) {
    return this.all(
      `SELECT entity_id, archived_at, archived_by, reason, note, redirect_url FROM entity_archive
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?))`,
      [workspaceId, JSON.stringify(ids)],
      row => ({
        ...(row as unknown as ArchiveDb),
        archived_at: new Date(row['archived_at'] as string)
      })
    );
  }

  async setArchiveDetails(workspaceId: string, entityId: string, details: ArchiveDetails) {
    this.run(
      `UPDATE entity_archive SET archived_by = ?, reason = ?, note = ?, redirect_url = ?
       WHERE workspace_id = ? AND entity_id = ?`,
      [
        details.archived_by,
        details.reason,
        details.note,
        details.redirect_url,
        workspaceId,
        entityId
      ]
    );
  }

  async possiblyReleased(workspaceId: string, ids: readonly string[]) {
    return this.all(
      `SELECT entity_id FROM entity_possibly_released
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?))`,
      [workspaceId, JSON.stringify(ids)],
      row => row['entity_id'] as string
    );
  }

  async getDeleteAfterMonths(workspaceId: string) {
    return (
      this.get<{ delete_after_months: number }>(
        'SELECT delete_after_months FROM workspace_archive_policy WHERE workspace_id = ?',
        [workspaceId]
      )?.delete_after_months ?? DEFAULT_DELETE_AFTER_MONTHS
    );
  }

  async setDeleteAfterMonths(workspaceId: string, months: number) {
    this.run(
      `INSERT INTO workspace_archive_policy (workspace_id, delete_after_months) VALUES (?, ?)
       ON CONFLICT (workspace_id) DO UPDATE SET delete_after_months = excluded.delete_after_months`,
      [workspaceId, months]
    );
  }
}

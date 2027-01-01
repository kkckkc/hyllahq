import { memberOfCatalogs } from '../../catalogs/db/postgresCatalogMembership';
import { isLeftOut } from '../../channels/db/postgresChannelConditions';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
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

/** How many records are written at a time. */
const RECORD_BATCH = 500;

type ListingRow = Omit<ListingDb, 'row'> & { sent_row: string };

const toListing = ({ sent_row, ...row }: ListingRow): ListingDb => ({
  target_id: row.target_id,
  entity_id: row.entity_id,
  root_id: row.root_id,
  row: JSON.parse(sent_row) as ListingDb['row'],
  run_id: row.run_id,
  release_id: row.release_id,
  history_sequence: row.history_sequence,
  layout: row.layout,
  listed_at: row.listed_at,
  delisted_at: row.delisted_at
});

export class PostgresListingsDatabase extends PostgresDatabaseBase implements ListingsDatabase {
  async record(
    workspaceId: string,
    targetId: string,
    rows: readonly SentRow[],
    runId: string,
    releaseId: string | null,
    at: Date
  ) {
    for (let start = 0; start < rows.length; start += RECORD_BATCH) {
      const batch = rows.slice(start, start + RECORD_BATCH).map(row => ({
        entity_id: row.entity_id,
        root_id: row.root_id,
        sent_row: JSON.stringify(row.row),
        history_sequence: row.history_sequence,
        layout: row.layout ?? null
      }));
      await this.sql`
        INSERT INTO channel_listing (workspace_id, target_id, entity_id, root_id, sent_row, run_id,
          release_id, history_sequence, layout, listed_at, delisted_at)
        SELECT ${workspaceId}, ${targetId}, v.entity_id, v.root_id, v.sent_row, ${runId},
          ${releaseId}, v.history_sequence, v.layout, ${at}, NULL
        FROM json_to_recordset(${JSON.stringify(batch)}::text::json)
          AS v(entity_id TEXT, root_id TEXT, sent_row TEXT, history_sequence INTEGER, layout TEXT)
        ON CONFLICT (target_id, entity_id) DO UPDATE SET root_id = excluded.root_id,
          sent_row = excluded.sent_row, run_id = excluded.run_id,
          release_id = excluded.release_id, history_sequence = excluded.history_sequence,
          layout = excluded.layout, listed_at = excluded.listed_at, delisted_at = NULL, unmatched = FALSE
      `.catch(normalizePostgresError);
    }
  }

  async delist(targetId: string, entityIds: readonly string[], at: Date) {
    await this.sql`
      UPDATE channel_listing SET delisted_at = ${at}
      WHERE target_id = ${targetId} AND delisted_at IS NULL
        AND entity_id = ANY(${[...entityIds]}::text[])
    `.catch(normalizePostgresError);
  }

  async listed(targetId: string, rootIds?: readonly string[]) {
    const rows = await this.sql<ListingRow[]>`
      SELECT * FROM channel_listing WHERE target_id = ${targetId} AND delisted_at IS NULL
        ${rootIds === undefined ? this.sql`` : this.sql`AND root_id = ANY(${[...rootIds]}::text[])`}
      ORDER BY entity_id
    `.catch(normalizePostgresError);
    return rows.map(toListing);
  }

  async listedLinks(targetId: string) {
    return await this.sql<ListedLinks[]>`
      SELECT entity_id, root_id, sent_row::jsonb -> 'links' AS links FROM channel_listing
      WHERE target_id = ${targetId} AND delisted_at IS NULL
        AND jsonb_typeof(sent_row::jsonb -> 'links') = 'object'
      ORDER BY entity_id
    `.catch(normalizePostgresError);
  }

  async listedAssets(targetId: string) {
    return await this.sql<ListedAssets[]>`
      SELECT entity_id, root_id, sent_row::jsonb -> 'assets' AS assets FROM channel_listing
      WHERE target_id = ${targetId} AND delisted_at IS NULL
      ORDER BY entity_id
    `.catch(normalizePostgresError);
  }

  async markUnmatched(targetId: string, matchingRoots: readonly string[] | null) {
    if (matchingRoots === null) {
      await this.sql`
        UPDATE channel_listing SET unmatched = FALSE WHERE target_id = ${targetId} AND unmatched
      `.catch(normalizePostgresError);
      return;
    }
    await this.sql`
      UPDATE channel_listing SET unmatched = NOT (root_id = ANY(${[...matchingRoots]}::text[]))
      WHERE target_id = ${targetId} AND delisted_at IS NULL
    `.catch(normalizePostgresError);
  }

  async markForRemoval(targetId: string, entityIds: readonly string[]) {
    await this.sql`
      UPDATE channel_listing SET unmatched = TRUE
      WHERE target_id = ${targetId} AND delisted_at IS NULL
        AND entity_id = ANY(${[...entityIds]}::text[])
    `.catch(normalizePostgresError);
  }

  async changeLayout(targetId: string, from: string, to: string | null) {
    await this.sql`
      UPDATE channel_listing SET layout = ${to} WHERE target_id = ${targetId} AND layout = ${from}
    `.catch(normalizePostgresError);
  }

  async pending(workspaceId: string, targetId: string) {
    // The catalog of the channel the target delivers, when it has one
    const catalog = this.sql`
      SELECT c.catalog_code FROM delivery_target t
      JOIN channel c ON c.workspace_id = t.workspace_id AND c.code = t.channel_code
      WHERE t.id = ${targetId} AND t.workspace_id = ${workspaceId} AND c.catalog_code IS NOT NULL`;
    const channel = this.sql`
      SELECT channel_code FROM delivery_target
      WHERE id = ${targetId} AND workspace_id = ${workspaceId}`;
    const rows = await this.sql<ListingRow[]>`
      WITH RECURSIVE archived (id) AS (
        SELECT id FROM entity WHERE workspace_id = ${workspaceId} AND status = 'archived'
        UNION SELECT e.id FROM entity e JOIN archived a ON e.parent_id = a.id WHERE e.workspace_id = ${workspaceId}
      )
      SELECT l.* FROM channel_listing l
      WHERE l.workspace_id = ${workspaceId} AND l.target_id = ${targetId} AND l.delisted_at IS NULL
        AND (l.unmatched OR l.entity_id IN (SELECT id FROM archived)
          OR NOT EXISTS (SELECT 1 FROM entity e WHERE e.workspace_id = l.workspace_id AND e.id = l.entity_id)
          OR (EXISTS (${catalog}) AND NOT ${memberOfCatalogs(this.sql, workspaceId, this.sql`l.entity_id`, catalog)})
          OR ${isLeftOut(this.sql, workspaceId, channel, this.sql`l.entity_id`)})
      ORDER BY l.entity_id
    `.catch(normalizePostgresError);
    return rows.map(toListing);
  }

  async listingsOf(workspaceId: string, ids: readonly string[]) {
    const rows = await this.sql<ListingRow[]>`
      SELECT * FROM channel_listing WHERE workspace_id = ${workspaceId}
        AND (entity_id = ANY(${[...ids]}::text[]) OR root_id = ANY(${[...ids]}::text[]))
      ORDER BY target_id, entity_id
    `.catch(normalizePostgresError);
    return rows.map(toListing);
  }

  async getArchives(workspaceId: string, ids: readonly string[]) {
    const rows = await this.sql<ArchiveDb[]>`
      SELECT entity_id, archived_at, archived_by, reason, note, redirect_url FROM entity_archive
      WHERE workspace_id = ${workspaceId} AND entity_id = ANY(${[...ids]}::text[])
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async setArchiveDetails(workspaceId: string, entityId: string, details: ArchiveDetails) {
    await this.sql`
      UPDATE entity_archive SET archived_by = ${details.archived_by}, reason = ${details.reason},
        note = ${details.note}, redirect_url = ${details.redirect_url}
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
  }

  async possiblyReleased(workspaceId: string, ids: readonly string[]) {
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT entity_id FROM entity_possibly_released
      WHERE workspace_id = ${workspaceId} AND entity_id = ANY(${[...ids]}::text[])
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  async getDeleteAfterMonths(workspaceId: string) {
    const [row] = await this.sql<{ delete_after_months: number }[]>`
      SELECT delete_after_months FROM workspace_archive_policy WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return row?.delete_after_months ?? DEFAULT_DELETE_AFTER_MONTHS;
  }

  async setDeleteAfterMonths(workspaceId: string, months: number) {
    await this.sql`
      INSERT INTO workspace_archive_policy (workspace_id, delete_after_months)
      VALUES (${workspaceId}, ${months})
      ON CONFLICT (workspace_id) DO UPDATE SET delete_after_months = excluded.delete_after_months
    `.catch(normalizePostgresError);
  }
}

import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import { readViewSearch } from '../../filters/storedFilters';
import type {
  SavedViewDb,
  SavedViewsDatabase,
  SavedViewWatchDb,
  WatchKey
} from './savedViewsDatabase';

/** The `query` column holds the filter together with the list options. */
type SavedViewRow = Omit<SavedViewDb, 'record_filter' | 'list_options'> & {
  query: Parameters<typeof readViewSearch>[0];
};

const queryOf = ({ record_filter, list_options }: SavedViewDb) => ({ record_filter, list_options });

const mapView = ({ query, ...row }: SavedViewRow): SavedViewDb => ({
  ...row,
  ...readViewSearch(query)
});

export class PostgresSavedViewsDatabase extends PostgresDatabaseBase implements SavedViewsDatabase {
  private json(value: unknown) {
    return value === null ? null : this.sql.json(value as postgres.JSONValue);
  }

  async listViews(workspaceId: string, userId: string, entityTypeId?: string) {
    const rows = await this.sql<SavedViewRow[]>`
      SELECT * FROM saved_view
      WHERE workspace_id = ${workspaceId} AND (user_id = ${userId} OR visibility = 'workspace')
        ${entityTypeId === undefined ? this.sql`` : this.sql`AND entity_type_id = ${entityTypeId}`}
      ORDER BY name, id
    `.catch(normalizePostgresError);
    return rows.map(mapView);
  }

  async getView(workspaceId: string, id: string) {
    const rows = await this.sql<SavedViewRow[]>`
      SELECT * FROM saved_view WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? mapView(rows[0]) : null;
  }

  async createView(view: SavedViewDb) {
    await this.sql`
      INSERT INTO saved_view (id, workspace_id, user_id, entity_type_id, name, visibility,
        query, columns, created_at, updated_at)
      VALUES (${view.id}, ${view.workspace_id}, ${view.user_id}, ${view.entity_type_id},
        ${view.name}, ${view.visibility}, ${this.json(queryOf(view))}, ${this.json(view.columns)},
        ${view.created_at}, ${view.updated_at})
    `.catch(normalizePostgresError);
  }

  async updateView(view: SavedViewDb) {
    const result = await this.sql`
      UPDATE saved_view SET name = ${view.name}, visibility = ${view.visibility},
        query = ${this.json(queryOf(view))}, columns = ${this.json(view.columns)},
        updated_at = ${view.updated_at}
      WHERE workspace_id = ${view.workspace_id} AND id = ${view.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteView(workspaceId: string, id: string) {
    const result = await this.sql`
      DELETE FROM saved_view WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async listWatches() {
    const rows = await this.sql<WatchKey[]>`
      SELECT v.workspace_id, w.view_id, w.user_id FROM saved_view_watch w
      JOIN saved_view v ON v.id = w.view_id ORDER BY v.workspace_id, w.view_id, w.user_id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listWatchedViewIds(workspaceId: string, userId: string) {
    const rows = await this.sql<{ view_id: string }[]>`
      SELECT w.view_id FROM saved_view_watch w JOIN saved_view v ON v.id = w.view_id
      WHERE v.workspace_id = ${workspaceId} AND w.user_id = ${userId}
    `.catch(normalizePostgresError);
    return rows.map(row => row.view_id);
  }

  async getWatch(viewId: string, userId: string) {
    const rows = await this.sql<SavedViewWatchDb[]>`
      SELECT * FROM saved_view_watch WHERE view_id = ${viewId} AND user_id = ${userId}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createWatch(watch: SavedViewWatchDb) {
    await this.sql`
      INSERT INTO saved_view_watch (view_id, user_id, match_ids, checked_at)
      VALUES (${watch.view_id}, ${watch.user_id}, ${this.json(watch.match_ids)},
        ${watch.checked_at})
      ON CONFLICT (view_id, user_id) DO NOTHING
    `.catch(normalizePostgresError);
  }

  async updateWatch(watch: SavedViewWatchDb, previous: Date) {
    const result = await this.sql`
      UPDATE saved_view_watch SET match_ids = ${this.json(watch.match_ids)},
        checked_at = ${watch.checked_at}
      WHERE view_id = ${watch.view_id} AND user_id = ${watch.user_id}
        AND checked_at = ${previous}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async resetWatches(viewId: string, at: Date) {
    await this.sql`
      UPDATE saved_view_watch SET match_ids = NULL, checked_at = ${at} WHERE view_id = ${viewId}
    `.catch(normalizePostgresError);
  }

  async deleteWatch(viewId: string, userId: string) {
    await this.sql`
      DELETE FROM saved_view_watch WHERE view_id = ${viewId} AND user_id = ${userId}
    `.catch(normalizePostgresError);
  }

  async deleteOtherWatches(viewId: string, userId: string) {
    await this.sql`
      DELETE FROM saved_view_watch WHERE view_id = ${viewId} AND user_id <> ${userId}
    `.catch(normalizePostgresError);
  }
}

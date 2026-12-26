import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import { readViewSearch } from '../../filters/storedFilters';
import type {
  SavedViewDb,
  SavedViewsDatabase,
  SavedViewWatchDb,
  WatchKey
} from './savedViewsDatabase';

const jsonOrNull = (value: unknown) => (value === null ? null : JSON.stringify(value));
const parsed = (value: unknown) => (value === null ? null : JSON.parse(value as string));

/** The `query` column holds the filter together with the list options. */
const queryOf = ({ record_filter, list_options }: SavedViewDb) =>
  JSON.stringify({ record_filter, list_options });

const mapView = ({ query, ...row }: Record<string, unknown>): SavedViewDb => ({
  ...(row as unknown as SavedViewDb),
  ...readViewSearch(parsed(query)),
  columns: parsed(row['columns']),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapWatch = (row: Record<string, unknown>): SavedViewWatchDb => ({
  ...(row as unknown as SavedViewWatchDb),
  match_ids: parsed(row['match_ids']),
  checked_at: new Date(row['checked_at'] as string)
});

export class SqliteSavedViewsDatabase extends SqliteDatabaseBase implements SavedViewsDatabase {
  async listViews(workspaceId: string, userId: string, entityTypeId?: string) {
    return this.all(
      `SELECT * FROM saved_view
       WHERE workspace_id = ? AND (user_id = ? OR visibility = 'workspace')
         ${entityTypeId === undefined ? '' : 'AND entity_type_id = ?'}
       ORDER BY name, id`,
      [workspaceId, userId, ...(entityTypeId === undefined ? [] : [entityTypeId])],
      mapView
    );
  }

  async getView(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM saved_view WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapView
    );
  }

  async createView(view: SavedViewDb) {
    this.run(
      `INSERT INTO saved_view (id, workspace_id, user_id, entity_type_id, name, visibility,
         query, columns, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        view.id,
        view.workspace_id,
        view.user_id,
        view.entity_type_id,
        view.name,
        view.visibility,
        queryOf(view),
        jsonOrNull(view.columns),
        view.created_at.toISOString(),
        view.updated_at.toISOString()
      ]
    );
  }

  async updateView(view: SavedViewDb) {
    return (
      this.run(
        `UPDATE saved_view SET name = ?, visibility = ?, query = ?, columns = ?, updated_at = ?
         WHERE workspace_id = ? AND id = ?`,
        [
          view.name,
          view.visibility,
          queryOf(view),
          jsonOrNull(view.columns),
          view.updated_at.toISOString(),
          view.workspace_id,
          view.id
        ]
      ).changes === 1
    );
  }

  async deleteView(workspaceId: string, id: string) {
    return (
      this.run('DELETE FROM saved_view WHERE workspace_id = ? AND id = ?', [workspaceId, id])
        .changes === 1
    );
  }

  async listWatches() {
    return this.all(
      `SELECT v.workspace_id, w.view_id, w.user_id FROM saved_view_watch w
       JOIN saved_view v ON v.id = w.view_id ORDER BY v.workspace_id, w.view_id, w.user_id`,
      [],
      row => ({ ...row }) as unknown as WatchKey
    );
  }

  async listWatchedViewIds(workspaceId: string, userId: string) {
    return this.all(
      `SELECT w.view_id FROM saved_view_watch w JOIN saved_view v ON v.id = w.view_id
       WHERE v.workspace_id = ? AND w.user_id = ?`,
      [workspaceId, userId],
      row => row['view_id'] as string
    );
  }

  async getWatch(viewId: string, userId: string) {
    return this.get(
      'SELECT * FROM saved_view_watch WHERE view_id = ? AND user_id = ?',
      [viewId, userId],
      mapWatch
    );
  }

  async createWatch(watch: SavedViewWatchDb) {
    this.run(
      `INSERT INTO saved_view_watch (view_id, user_id, match_ids, checked_at)
       VALUES (?, ?, ?, ?) ON CONFLICT (view_id, user_id) DO NOTHING`,
      [watch.view_id, watch.user_id, jsonOrNull(watch.match_ids), watch.checked_at.toISOString()]
    );
  }

  async updateWatch(watch: SavedViewWatchDb, previous: Date) {
    return (
      this.run(
        `UPDATE saved_view_watch SET match_ids = ?, checked_at = ?
         WHERE view_id = ? AND user_id = ? AND checked_at = ?`,
        [
          jsonOrNull(watch.match_ids),
          watch.checked_at.toISOString(),
          watch.view_id,
          watch.user_id,
          previous.toISOString()
        ]
      ).changes === 1
    );
  }

  async resetWatches(viewId: string, at: Date) {
    this.run('UPDATE saved_view_watch SET match_ids = NULL, checked_at = ? WHERE view_id = ?', [
      at.toISOString(),
      viewId
    ]);
  }

  async deleteWatch(viewId: string, userId: string) {
    this.run('DELETE FROM saved_view_watch WHERE view_id = ? AND user_id = ?', [viewId, userId]);
  }

  async deleteOtherWatches(viewId: string, userId: string) {
    this.run('DELETE FROM saved_view_watch WHERE view_id = ? AND user_id <> ?', [viewId, userId]);
  }
}

import type { ListOptions } from '@hyllahq/api-types/entitiesContract';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import type { SavedViewVisibility } from '@hyllahq/api-types/savedViewsContract';

export type SavedViewDb = {
  id: string;
  workspace_id: string;
  /** Who made it */
  user_id: string;
  entity_type_id: string;
  name: string;
  visibility: SavedViewVisibility;
  record_filter: RecordFilter;
  /** What the list shows and sorts by beside the filter. */
  list_options: ListOptions;
  columns: string[] | null;
  created_at: Date;
  updated_at: Date;
};

export type SavedViewWatchDb = {
  view_id: string;
  user_id: string;
  /** The records matched last; null when there is nothing to compare with yet. */
  match_ids: string[] | null;
  checked_at: Date;
};

export type WatchKey = { workspace_id: string; view_id: string; user_id: string };

export type SavedViewsDatabase = {
  /** The user's own views and those shared with the workspace, by name. */
  listViews(workspaceId: string, userId: string, entityTypeId?: string): Promise<SavedViewDb[]>;
  getView(workspaceId: string, id: string): Promise<SavedViewDb | null>;
  createView(view: SavedViewDb): Promise<void>;
  updateView(view: SavedViewDb): Promise<boolean>;
  /** Removes the view with its watches. */
  deleteView(workspaceId: string, id: string): Promise<boolean>;
  /** Every watch of every workspace, without the matches, which can be long. */
  listWatches(): Promise<WatchKey[]>;
  /** The ids of the views the user watches in the workspace. */
  listWatchedViewIds(workspaceId: string, userId: string): Promise<string[]>;
  getWatch(viewId: string, userId: string): Promise<SavedViewWatchDb | null>;
  /** Saves it unless the user watches the view already. */
  createWatch(watch: SavedViewWatchDb): Promise<void>;
  /** Saves it if the watch was last checked at `previous`; returns whether it was saved. */
  updateWatch(watch: SavedViewWatchDb, previous: Date): Promise<boolean>;
  /** Forgets what every watcher of the view matched last. */
  resetWatches(viewId: string, at: Date): Promise<void>;
  deleteWatch(viewId: string, userId: string): Promise<void>;
  /** Removes the watches of everyone but this user. */
  deleteOtherWatches(viewId: string, userId: string): Promise<void>;
};

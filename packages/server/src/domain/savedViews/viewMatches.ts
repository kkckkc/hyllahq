import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { asksUnreadableLocale, reachedSearch } from '../entities/searchReach';
import type { SavedViewDb } from './db/savedViewsDatabase';

/** The records the view matches for this user, or null when it may not be run for them. */
export const viewMatches = async (db: DatabaseAdapter, access: Access, view: SavedViewDb) => {
  if (asksUnreadableLocale(access, view.query)) return null;
  return db.entities.searchEntityIds(
    view.workspace_id,
    await reachedSearch(db, access, view.workspace_id, {
      ...view.query,
      entity_type_id: view.entity_type_id
    })
  );
};

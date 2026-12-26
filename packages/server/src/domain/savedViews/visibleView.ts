import type { DatabaseAdapter } from '../../db/database';

/** The view, if it is of the record type and the user may see it; null otherwise. */
export const visibleView = async (
  db: DatabaseAdapter,
  workspace: string,
  userId: string,
  { entity_type_id, view_id }: { entity_type_id: string; view_id: string }
) => {
  const view = await db.savedViews.getView(workspace, view_id);
  return view !== null &&
    view.entity_type_id === entity_type_id &&
    (view.visibility === 'workspace' || view.user_id === userId)
    ? view
    : null;
};

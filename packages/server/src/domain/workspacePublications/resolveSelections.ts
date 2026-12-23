import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import type {
  PublicationSelection,
  WorkspacePublication
} from '@hyllahq/api-types/workspacePublicationsContract';
import type { DatabaseAdapter } from '../../db/database';
import { SelectionError } from '../bulkActions/selection';

/** A view that a publication can follow: one that everybody in the workspace can see. */
const sharedView = async (
  db: DatabaseAdapter,
  workspace: string,
  selection: PublicationSelection
) => {
  if (selection.view_id === undefined) return null;
  const view = await db.savedViews.getView(workspace, selection.view_id);
  return view?.visibility === 'workspace' && view.entity_type_id === selection.entity_type_id
    ? view
    : null;
};

/** The selections with the criteria that the views they follow have now. */
export const resolveSelections = async (
  db: DatabaseAdapter,
  workspace: string,
  selections: readonly PublicationSelection[]
): Promise<BulkSelection[]> => {
  const resolved: BulkSelection[] = [];
  for (const selection of selections) {
    const { entity_type_id, ids, filter, view_id } = selection;
    if (view_id === undefined) {
      resolved.push({ entity_type_id, ids, filter });
      continue;
    }
    const view = await sharedView(db, workspace, selection);
    if (view === null) {
      throw new SelectionError(
        'view_unavailable',
        'The saved view that is followed has been deleted, or is not shared with the workspace. ' +
          'Choose what to publish again'
      );
    }
    resolved.push({ entity_type_id, filter: view.query });
  }
  return resolved;
};

/** The selections as they are shown, also when a view can no longer be followed. */
export const describeSelections = async (
  db: DatabaseAdapter,
  workspace: string,
  selections: readonly PublicationSelection[]
): Promise<WorkspacePublication['selections']> => {
  const described: WorkspacePublication['selections'] = [];
  for (const selection of selections) {
    const view = await sharedView(db, workspace, selection);
    described.push({ ...selection, view: view && { name: view.name, filter: view.query } });
  }
  return described;
};

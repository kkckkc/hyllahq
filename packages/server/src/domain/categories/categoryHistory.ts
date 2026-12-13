import type { HistoryInput } from '../history/historyService';
import type { CategoryDb } from './db/categoriesDatabase';

/** A placement in a category as a version holds it: by category id, naming the category. */
export const categoryChange = (
  entityId: string,
  category: CategoryDb,
  removed: boolean
): HistoryInput => {
  const state = {
    tree_code: category.tree_code,
    code: category.code,
    label: category.label
  };
  return {
    entityId,
    kind: 'category',
    targetKey: category.id,
    old: removed ? state : null,
    new: removed ? null : state
  };
};

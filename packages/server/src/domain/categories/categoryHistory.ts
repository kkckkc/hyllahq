import type { HistoryInput } from '../history/historyService';
import type { CategoryDb, CategoryOverrideDb } from './db/categoriesDatabase';

const categoryState = ({ tree_code, code, label }: CategoryDb) => ({ tree_code, code, label });

/** A placement in a category as a version holds it: by category id, naming the category. */
export const categoryChange = (
  entityId: string,
  category: CategoryDb,
  removed: boolean
): HistoryInput => {
  const state = categoryState(category);
  return {
    entityId,
    kind: 'category',
    targetKey: category.id,
    old: removed ? state : null,
    new: removed ? null : state
  };
};

type OverrideKind = CategoryOverrideDb['kind'] | null;

/** A record being pinned in or excluded from a smart category, or neither any more. */
export const overrideChange = (
  entityId: string,
  category: CategoryDb,
  before: OverrideKind,
  after: OverrideKind
): HistoryInput => {
  const state = (kind: OverrideKind) =>
    kind === null ? null : { override: kind, ...categoryState(category) };
  return {
    entityId,
    kind: 'category_override',
    targetKey: category.id,
    old: state(before),
    new: state(after)
  };
};

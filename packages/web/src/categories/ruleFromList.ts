import { NOT_IN_CATEGORIES, type SmartCriteria } from '@hyllahq/api-types/categoriesContract';
import type { Condition } from '@hyllahq/api-types/recordFilter';
import type { ListedFilter } from '../catalog/lastListFilter';
import { searchableFilter } from '../catalog/searchFilter';

/**
 * The criteria that match what a record list is narrowed to, and the conditions that a category
 * cannot ask about. The criteria are null when nothing else narrows the list.
 */
export const ruleFromList = ({
  entityTypeId,
  record_filter
}: ListedFilter): { criteria: SmartCriteria | null; leftOut: Condition[] } => {
  const { match, conditions } = searchableFilter(record_filter);
  const usable = conditions.filter(one => !NOT_IN_CATEGORIES.includes(one.field));
  return {
    criteria:
      usable.length === 0
        ? null
        : { entity_type_id: entityTypeId, record_filter: { match, conditions: usable } },
    leftOut: conditions.filter(one => NOT_IN_CATEGORIES.includes(one.field))
  };
};

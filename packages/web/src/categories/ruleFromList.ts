import { NOT_IN_CATEGORIES, type SmartCriteria } from '@hyllahq/api-types/categoriesContract';
import { isSearchable } from '@hyllahq/api-types/recordBasics';
import { fromFlatFilter } from '@hyllahq/api-types/recordFilterConversion';
import type { ListedFilter } from '../catalog/lastListFilter';

/**
 * The criteria that match what a record list is narrowed to. A category cannot ask about categories
 * or readiness, so those are left out; the criteria are null when nothing else narrows the list.
 */
export const ruleFromList = ({
  entityTypeId,
  filter
}: ListedFilter): { criteria: SmartCriteria | null; leftOut: boolean } => {
  const { match, conditions } = fromFlatFilter(filter).record_filter;
  const usable = conditions.filter(
    one =>
      !NOT_IN_CATEGORIES.includes(one.field) && (one.field !== 'text' || isSearchable(one.text))
  );
  return {
    criteria:
      usable.length === 0
        ? null
        : { entity_type_id: entityTypeId, record_filter: { match, conditions: usable } },
    leftOut: conditions.some(one => NOT_IN_CATEGORIES.includes(one.field))
  };
};

import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import type { ListedFilter } from '../catalog/lastListFilter';
import { cleanRule } from './cleanRule';

/**
 * The criteria that match what a record list is narrowed to. A rule cannot be about categories or
 * readiness, so those filters are left out; the rule is null when nothing else narrows the list.
 */
export const ruleFromList = ({
  entityTypeId,
  filter
}: ListedFilter): { rule: CategoryRule | null; leftOut: boolean } => {
  const {
    category_ids,
    uncategorized_tree,
    readiness,
    readiness_channel: _channel,
    readiness_locale: _locale,
    completeness_max,
    ...rest
  } = filter;
  const { entity_type_id: _type, ...criteria } = cleanRule({
    ...rest,
    // The list, as a rule, only asks for incomplete records
    ...(completeness_max === undefined ? {} : { completeness_max: 99 }),
    entity_type_id: entityTypeId
  });
  const given = Object.fromEntries(
    Object.entries(criteria).filter(([, value]) => value !== undefined)
  );
  return {
    rule: Object.keys(given).length > 0 ? { ...given, entity_type_id: entityTypeId } : null,
    leftOut:
      (category_ids?.length ?? 0) > 0 || uncategorized_tree !== undefined || readiness !== undefined
  };
};

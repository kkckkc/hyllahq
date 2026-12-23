import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { isSearchable } from '@hyllahq/api-types/entitiesContract';

const isGiven = (filter: NonNullable<CategoryRule['attribute_filters']>[number]) =>
  (filter.values?.length ?? 0) > 0 || Boolean(filter.min) || Boolean(filter.max);

/** Drops what is left empty, so that a rule holds only what narrows it. */
export const cleanRule = (rule: CategoryRule): CategoryRule => ({
  ...rule,
  status: rule.status || undefined,
  family_ids: rule.family_ids?.length ? rule.family_ids : undefined,
  catalog: rule.catalog || undefined,
  // A criterion that is still without values is not part of the rule yet
  attribute_filters: rule.attribute_filters?.some(isGiven)
    ? rule.attribute_filters.filter(isGiven)
    : undefined,
  q: rule.q && isSearchable(rule.q.trim()) ? rule.q.trim() : undefined
});

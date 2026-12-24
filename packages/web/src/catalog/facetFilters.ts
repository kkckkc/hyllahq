import type { AttributeFilter } from '@hyllahq/api-types/entitiesContract';
import { attributeFilterSchema } from '@hyllahq/api-types/entitiesContract';
import {
  convertMeasurement,
  type MeasurementFamily,
  measurementFamilies
} from '@hyllahq/api-types/measurementUnits';

/** The attribute filters of a URL, leaving out what is not one. */
export const parseAttributeFilters = (value: unknown): AttributeFilter[] =>
  Array.isArray(value)
    ? value.flatMap(item => {
        const parsed = attributeFilterSchema.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      })
    : [];

/** The ids of a list in a URL; a single id, as older links hold, counts as a list of one. */
export const parseIdList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (id): id is string => typeof id === 'string' && id !== ''
  );

/** The filters with one attribute's replaced, or removed when `next` says nothing about it. */
export const withAttributeFilter = (
  filters: readonly AttributeFilter[],
  attributeId: string,
  next: Omit<AttributeFilter, 'attribute_id'>
): AttributeFilter[] | undefined => {
  const others = filters.filter(filter => filter.attribute_id !== attributeId);
  const values = next.values?.length ? next.values : undefined;
  const min = next.min === '' ? undefined : next.min;
  const max = next.max === '' ? undefined : next.max;
  const given = values !== undefined || min !== undefined || max !== undefined;
  const result = given
    ? [
        ...others,
        {
          attribute_id: attributeId,
          ...(values ? { values } : {}),
          ...(min === undefined ? {} : { min }),
          ...(max === undefined ? {} : { max })
        }
      ]
    : others;
  return result.length > 0 ? result : undefined;
};

export type Measure = { family: MeasurementFamily; unit: string };

/** A typed amount in the family's base unit, which is what filters compare. */
export const toBaseAmount = (amount: string, measure: Measure | undefined) => {
  if (amount.trim() === '' || !measure) return amount.trim();
  const number = Number(amount);
  if (!Number.isFinite(number)) return '';
  const { baseUnit } = measurementFamilies[measure.family];
  return String(convertMeasurement(measure.family, number, measure.unit, baseUnit));
};

/** A bound of a filter as it was typed. */
export const fromBaseAmount = (bound: string | undefined, measure: Measure | undefined) => {
  if (bound === undefined || !measure) return bound ?? '';
  const { baseUnit } = measurementFamilies[measure.family];
  return String(convertMeasurement(measure.family, Number(bound), baseUnit, measure.unit));
};

type TreeNode = { id: string; parent_id: string | null; label: string; sort_order: number };

/** The categories of a tree depth first, each with how deep it is. */
export const flattenCategories = <T extends TreeNode>(categories: readonly T[]) => {
  const children = (parent: string | null, depth: number): { category: T; depth: number }[] =>
    categories
      .filter(category => category.parent_id === parent)
      .toSorted((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label))
      .flatMap(category => [{ category, depth }, ...children(category.id, depth + 1)]);
  return children(null, 0);
};

/** The facets to show: those the user added, and those a filter of the list narrows by. */
export const shownFacetAttributes = <T extends { id: string }>(
  candidates: readonly T[],
  added: readonly string[],
  filters: readonly AttributeFilter[]
) =>
  candidates.filter(
    attribute =>
      added.includes(attribute.id) || filters.some(filter => filter.attribute_id === attribute.id)
  );

export type BuiltInFacetId =
  'family' | 'catalog' | 'category' | 'completeness' | 'readiness' | 'signals' | 'translation';

/** The built-in facets to show: those the user did not hide, and those that narrow the list. */
export const shownBuiltInFacets = <T extends { id: BuiltInFacetId; selected: boolean }>(
  facets: readonly T[],
  hidden: readonly string[]
) => facets.filter(facet => facet.selected || !hidden.includes(facet.id));

/** The ids from a category up to its root, the category itself first. */
export const categoryPathIds = (categories: readonly TreeNode[], id: string | undefined) => {
  const byId = new Map(categories.map(category => [category.id, category]));
  const path: string[] = [];
  for (
    let current = id === undefined ? undefined : byId.get(id);
    current && !path.includes(current.id);
    current = current.parent_id === null ? undefined : byId.get(current.parent_id)
  ) {
    path.push(current.id);
  }
  return path;
};

/** The categories to list: those that are open, with the chain down to them, and no collapsed ones. */
export const visibleCategories = <T extends TreeNode>(
  categories: readonly T[],
  expanded: ReadonlySet<string>
) => {
  const flat = flattenCategories(categories);
  const parentOf = new Map(categories.map(category => [category.id, category.parent_id]));
  return flat.filter(({ category }) => {
    for (let parent = parentOf.get(category.id); parent; parent = parentOf.get(parent)) {
      if (!expanded.has(parent)) return false;
    }
    return true;
  });
};

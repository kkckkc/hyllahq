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

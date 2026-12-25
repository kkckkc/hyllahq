import type { EntitySearchFilterInput } from './entitiesContract';

/** Fields that together are one criterion: the later ones say nothing without the first. */
const TOGETHER = {
  completeness_channel: ['completeness_locale', 'completeness_min', 'completeness_max'],
  signal_channel: [
    'signal_kind',
    'signal_locale',
    'signal_statuses',
    'signal_min',
    'signal_max',
    'signal_sort'
  ]
} as const;

/**
 * The criteria one at a time, each still a search of its own: completeness and signals with all
 * that belongs to them, and each attribute with the locale its values are read in.
 */
export const splitCriteria = <C extends EntitySearchFilterInput>(criteria: C): Partial<C>[] => {
  const { attribute_filters: attributes = [], locale, ...rest } = criteria;
  const parts = new Map<string, Record<string, unknown>>();
  for (const [key, value] of Object.entries(rest)) {
    if (value === undefined) continue;
    const group =
      Object.entries(TOGETHER).find(
        ([first, others]) => first === key || (others as readonly string[]).includes(key)
      )?.[0] ?? key;
    parts.set(group, { ...parts.get(group), [key]: value });
  }
  const own = locale === undefined ? {} : { locale };
  return [
    ...parts.values(),
    ...attributes.map(filter => ({ ...own, attribute_filters: [filter] })),
    // On its own the locale narrows nothing, but it is not lost
    ...(attributes.length === 0 && locale !== undefined ? [own] : [])
  ] as Partial<C>[];
};

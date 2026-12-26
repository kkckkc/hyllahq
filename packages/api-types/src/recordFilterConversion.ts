import type { z } from 'zod';
import {
  type AttributeFilter,
  type EntitySearchFilterInput,
  entitySearchFilterSchema,
  entitySearchFilterShape,
  listOptionKeys,
  type ListOptions,
  MAX_ATTRIBUTE_FILTERS
} from './entitiesContract';
import type { AttributeCondition, Condition, RecordFilter } from './recordFilter';

/** A filter with what a list shows and sorts by, which does not change what matches. */
export type RecordSearch = { record_filter: RecordFilter; list_options: ListOptions };

type Selected = { record_filter: RecordFilter; list_options?: ListOptions };

const withoutUnset = <T extends object>(values: T) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as T;

/** Whether a bound is compared with the number of a value, not with its text. */
const isNumeric = (bound: string) => bound.trim() !== '' && Number.isFinite(Number(bound));

const fromAttributeFilter = (
  { attribute_id, values, min, max }: AttributeFilter,
  place: Pick<AttributeCondition, 'locale' | 'channel'>
): Condition => {
  const about = { field: 'attribute' as const, attribute_id, ...place };
  if (values === undefined) return { ...about, op: 'range', ...withoutUnset({ min, max }) };
  // One value had to be listed and within the bounds. A listed value has no number to compare
  const within = values.filter(
    value =>
      (min === undefined || (!isNumeric(min) && value >= min)) &&
      (max === undefined || (!isNumeric(max) && value <= max))
  );
  return { ...about, op: 'any_of', values: within };
};

const conditionsOf = (flat: EntitySearchFilterInput): Condition[] => {
  const conditions: Condition[] = [];
  const add = (condition: Condition) => conditions.push(withoutUnset(condition));
  if (flat.status !== undefined) add({ field: 'status', op: 'any_of', values: [flat.status] });
  if (flat.family_ids !== undefined) {
    add({ field: 'family', op: 'any_of', values: flat.family_ids });
  }
  if (flat.catalog !== undefined) add({ field: 'catalog', op: 'any_of', values: [flat.catalog] });
  if (flat.channel !== undefined) add({ field: 'channel', channel: flat.channel });
  if (flat.category_ids !== undefined) {
    add({ field: 'category', op: 'any_of', values: flat.category_ids });
  }
  if (flat.uncategorized_tree !== undefined) {
    add({ field: 'uncategorized', tree: flat.uncategorized_tree });
  }
  if (flat.identifier_system !== undefined) {
    add({ field: 'identifier', op: 'is_not_empty', system: flat.identifier_system });
  }
  const place = withoutUnset({ locale: flat.locale, channel: flat.channel });
  for (const one of flat.attribute_filters ?? []) add(fromAttributeFilter(one, place));
  if (flat.q !== undefined && flat.q !== '') add({ field: 'text', text: flat.q });
  if (flat.outdated_locale !== undefined) add({ field: 'outdated', locale: flat.outdated_locale });
  // Without all its parts a criterion narrowed nothing
  const { completeness_channel, completeness_locale, completeness_min, completeness_max } = flat;
  if (
    completeness_channel !== undefined &&
    completeness_locale !== undefined &&
    (completeness_min !== undefined || completeness_max !== undefined)
  ) {
    add({
      field: 'completeness',
      channel: completeness_channel,
      locale: completeness_locale,
      min: completeness_min,
      max: completeness_max
    });
  }
  const { readiness, readiness_channel, readiness_locale } = flat;
  if (
    readiness !== undefined &&
    readiness_channel !== undefined &&
    readiness_locale !== undefined
  ) {
    add({
      field: 'readiness',
      channel: readiness_channel,
      locale: readiness_locale,
      value: readiness
    });
  }
  const { signal_channel, signal_kind, signal_locale } = flat;
  if (signal_channel !== undefined && signal_kind !== undefined) {
    const listing = signal_kind === 'listing_status';
    const limits = listing
      ? { statuses: flat.signal_statuses }
      : { min: flat.signal_min, max: flat.signal_max };
    if (Object.values(limits).some(limit => limit !== undefined)) {
      add({
        field: 'signal',
        channel: signal_channel,
        kind: signal_kind,
        locale: signal_locale,
        ...withoutUnset(limits)
      });
    }
  }
  return conditions;
};

/** What a list shows and sorts by, of a search in either form. */
export const listOptionsOf = (search: ListOptions): ListOptions =>
  withoutUnset(
    Object.fromEntries(listOptionKeys.map(key => [key, search[key]])) as unknown as ListOptions
  );

/**
 * A search in the form from before there were conditions, which matches the same records. With
 * `any_of`, as smart categories had, it matches what any of those match.
 */
export const fromFlatFilter = (
  flat: EntitySearchFilterInput & { any_of?: readonly EntitySearchFilterInput[] | undefined }
): RecordSearch => {
  const { any_of, ...rest } = flat;
  const list_options = listOptionsOf(rest);
  if (any_of === undefined) {
    return { record_filter: { match: 'all', conditions: conditionsOf(rest) }, list_options };
  }
  const each = any_of.map(conditionsOf);
  // One that narrowed nothing let every record in
  const conditions = each.some(one => one.length === 0) ? [] : each.flat();
  return { record_filter: { match: 'any', conditions }, list_options };
};

export const sorted = (value: unknown) =>
  JSON.stringify(value, (_key, part: unknown) =>
    typeof part === 'object' && part !== null && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : part
  );

const sameSearch = (a: RecordSearch, b: Selected) => {
  const keysOf = ({ record_filter: { conditions } }: Selected) =>
    conditions.map(sorted).toSorted().join('\n');
  return (
    keysOf(a) === keysOf(b) &&
    (b.list_options === undefined || sorted(a.list_options) === sorted(b.list_options))
  );
};

/** One condition in the old form, or null when that has no words for it. */
const flatPartOf = (condition: Condition): EntitySearchFilterInput | null => {
  switch (condition.field) {
    case 'status':
      return condition.op === 'any_of' && condition.values.length === 1
        ? { status: condition.values[0] }
        : null;
    case 'family':
      return condition.op === 'any_of' ? { family_ids: condition.values } : null;
    case 'category':
      return condition.op === 'any_of' ? { category_ids: condition.values } : null;
    case 'uncategorized':
      return { uncategorized_tree: condition.tree };
    case 'catalog':
      return condition.op === 'any_of' && condition.values.length === 1
        ? { catalog: condition.values[0] }
        : null;
    case 'channel':
      return { channel: condition.channel };
    case 'identifier':
      return condition.op === 'is_not_empty' ? { identifier_system: condition.system } : null;
    case 'text':
      return { q: condition.text };
    case 'outdated':
      return { outdated_locale: condition.locale };
    case 'completeness':
      return withoutUnset({
        completeness_channel: condition.channel,
        completeness_locale: condition.locale,
        completeness_min: condition.min,
        completeness_max: condition.max
      });
    case 'readiness':
      return {
        readiness: condition.value,
        readiness_channel: condition.channel,
        readiness_locale: condition.locale
      };
    case 'signal':
      return withoutUnset({
        signal_channel: condition.channel,
        signal_kind: condition.kind,
        signal_locale: condition.locale,
        signal_statuses: condition.statuses,
        signal_min: condition.min,
        signal_max: condition.max
      });
    case 'attribute': {
      const { attribute_id, locale } = condition;
      const place = withoutUnset({ locale });
      if (condition.op === 'any_of' && condition.values.length > 0) {
        return { ...place, attribute_filters: [{ attribute_id, values: condition.values }] };
      }
      return condition.op === 'range'
        ? {
            ...place,
            attribute_filters: [
              { attribute_id, ...withoutUnset({ min: condition.min, max: condition.max }) }
            ]
          }
        : null;
    }
  }
};

/** Whether the filters ask the same. The order of conditions says nothing. */
export const sameFilter = (a: RecordFilter, b: RecordFilter) =>
  sameSearch({ record_filter: a, list_options: {} }, { record_filter: b }) &&
  (a.match === b.match || a.conditions.length <= 1);

type InEitherForm = {
  filter?: EntitySearchFilterInput | undefined;
  record_filter?: RecordFilter | undefined;
};

/**
 * For `refine`: that criteria given in both forms ask the same, as when what was returned is sent
 * back. `read` is how the old form is read.
 */
export const formsAgree =
  (read: (given: { filter: EntitySearchFilterInput }) => InEitherForm = inNewForm) =>
  ({ filter, record_filter }: InEitherForm) => {
    const old = filter && read({ filter }).record_filter;
    return old === undefined || record_filter === undefined || sameFilter(old, record_filter);
  };
export const FORMS_MESSAGE = 'record_filter and the deprecated filter ask different things';

/** As `formsAgree`, for a saved view. */
export const viewFormsAgree = ({
  query,
  record_filter,
  list_options
}: {
  query?: EntitySearchFilterInput | undefined;
  record_filter?: RecordFilter | undefined;
  list_options?: ListOptions | undefined;
}) => {
  if (query === undefined) return true;
  const old = fromFlatFilter(query);
  return (
    (record_filter === undefined || sameFilter(old.record_filter, record_filter)) &&
    (list_options === undefined || sorted(old.list_options) === sorted(list_options))
  );
};

/** As `formsAgree`, for a smart category, whose old form had `any_of`. */
export const ruleSays = (rule: Parameters<typeof fromFlatFilter>[0], record_filter: RecordFilter) =>
  sameFilter(fromFlatFilter(rule).record_filter, record_filter);

/** The search in the old form, or null when that cannot say the same. */
export const toFlatFilter = (search: Selected): EntitySearchFilterInput | null => {
  const { match, conditions } = search.record_filter;
  if (match === 'any' && conditions.length > 1) return null;
  const parts = conditions.map(flatPartOf);
  if (parts.some(part => part === null)) return null;
  const attributes = parts.flatMap(part => part?.attribute_filters ?? []);
  if (attributes.length > MAX_ATTRIBUTE_FILTERS) return null;
  const flat: EntitySearchFilterInput = {
    ...(Object.assign({}, ...parts) as EntitySearchFilterInput),
    ...search.list_options,
    ...(attributes.length === 0 ? {} : { attribute_filters: attributes })
  };
  // Whatever was lost on the way, such as a second locale, shows when it is read back
  return sameSearch(fromFlatFilter(flat), search) ? flat : null;
};

/** Conditions of which any must hold, each in the old form; null when that cannot say the same. */
export const toFlatAlternatives = (
  conditions: readonly Condition[]
): EntitySearchFilterInput[] | null => {
  const parts = conditions.flatMap(condition => {
    const flat = flatPartOf(condition);
    const back = flat && fromFlatFilter(flat).record_filter.conditions;
    return flat && back?.length === 1 && sorted(back[0]) === sorted(condition) ? [flat] : [];
  });
  return parts.length === conditions.length ? parts : null;
};

/** The parameters of a search in either form, in the new one; those that are about more stay. */
export const inNewSearch = <S extends EntitySearchFilterInput & { record_filter?: RecordFilter }>(
  search: S
) => {
  const others = Object.fromEntries(
    Object.entries(search).filter(([key]) => !(key in entitySearchFilterShape))
  ) as Omit<S, keyof EntitySearchFilterInput | 'record_filter'>;
  const { record_filter, list_options } = fromFlatFilter(search);
  return { ...others, ...list_options, record_filter: search.record_filter ?? record_filter };
};

/** Criteria that were given in either form, in the new one. */
export const inNewForm = <
  S extends {
    filter?: EntitySearchFilterInput | undefined;
    record_filter?: RecordFilter | undefined;
  }
>({
  filter,
  record_filter,
  ...rest
}: S): Omit<S, 'filter' | 'record_filter'> & { record_filter?: RecordFilter } => {
  const given =
    record_filter ?? (filter === undefined ? undefined : fromFlatFilter(filter).record_filter);
  return { ...rest, ...(given === undefined ? {} : { record_filter: given }) };
};

/**
 * Criteria of a release that were given in either form, in the new one. Completeness and readiness
 * are those of the release's own channel and locale, so the old form could leave theirs out.
 */
export const inNewReleaseForm = <
  S extends {
    filter?: EntitySearchFilterInput | undefined;
    record_filter?: RecordFilter | undefined;
  }
>({
  filter,
  ...selection
}: S) => {
  const own = {
    completeness_channel: '',
    completeness_locale: '',
    readiness_channel: '',
    readiness_locale: ''
  };
  return inNewForm({
    ...selection,
    ...(filter === undefined ? {} : { filter: { ...own, ...withoutUnset(filter) } })
  } as Omit<S, 'filter'> & { filter?: EntitySearchFilterInput });
};

/** The search in the old form, if that can say the same in the shape of the schema. */
export const oldFormAs = <T>(schema: z.ZodType<T>, search: Selected): T | undefined => {
  const flat = toFlatFilter(search);
  return flat === null ? undefined : schema.safeParse(flat).data;
};

/** Criteria as they are returned: in both forms, without the old one when it cannot say the same. */
export const inBothForms = <S extends { record_filter?: RecordFilter | undefined }>(
  selection: S
): S & { filter?: EntitySearchFilterInput } => {
  const { record_filter } = selection;
  const filter = record_filter && oldFormAs(entitySearchFilterSchema, { record_filter });
  return { ...selection, ...(filter === undefined ? {} : { filter }) };
};

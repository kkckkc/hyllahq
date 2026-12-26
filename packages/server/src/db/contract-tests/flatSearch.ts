import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import { fromFlatFilter, inNewSearch } from '@hyllahq/api-types/recordFilterConversion';
import type { EntitySearchFilter, SearchFilter } from '../../domain/entities/db/entitiesDatabase';

/** A search in the flat form, with `any_of` as smart categories had it. */
export type FlatSearch = Partial<Omit<EntitySearchFilter, 'filter'>> &
  EntitySearchFilterInput & { any_of?: EntitySearchFilterInput[] };

/** A flat search as the repository takes it, converted as the API does. */
export const flatSearch = <S extends FlatSearch>({ any_of, ...search }: S) => {
  const { record_filter, ...others } = inNewSearch(search);
  // The flat form has no whole values, which are the only ones to look up first
  const filter = (
    any_of === undefined ? record_filter : fromFlatFilter({ any_of }).record_filter
  ) as SearchFilter;
  return { ...others, filter };
};

import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type {
  CatalogCriterion,
  CatalogException,
  CatalogExceptionInput
} from '@hyllahq/api-types/catalogsContract';
import type { CategoryException } from '../categories/CategoryExceptions';
import { criteriaOf, draftOf, type RuleDraft } from '../categories/ruleDraft';

/** The conditions of a catalog as they are edited: a draft for each record type. */
export const draftsOf = (criteria: readonly CatalogCriterion[]): RuleDraft[] =>
  criteria.map(draftOf);

/** The conditions the drafts stand for; rows that are unfinished are left out. */
export const catalogCriteriaOf = (
  drafts: readonly RuleDraft[],
  attributes: readonly Attribute[]
): CatalogCriterion[] =>
  drafts.map(draft => {
    const { entity_type_id, record_filter } = criteriaOf(draft, attributes);
    return { entity_type_id, record_filter };
  });

export const shownExceptions = (saved: readonly CatalogException[]): CategoryException[] =>
  saved.map(({ id, title, entity_type_id, mode }) => ({
    id,
    title: title ?? id,
    kind: mode === 'include' ? 'pin' : 'exclude',
    entityTypeId: entity_type_id
  }));

/** What to change so that the exceptions become the chosen ones, for the types with conditions. */
export const exceptionChanges = (
  saved: readonly CategoryException[],
  chosen: readonly CategoryException[],
  drafts: readonly RuleDraft[]
): CatalogExceptionInput[] => {
  const types = new Set<string | undefined>(drafts.map(draft => draft.entityTypeId));
  const before = new Map(saved.map(one => [one.id, one.kind]));
  const kept = new Set(chosen.map(one => one.id));
  return [
    ...chosen
      .filter(one => types.has(one.entityTypeId) && before.get(one.id) !== one.kind)
      .map(({ id, kind }) => ({
        entity_id: id,
        mode: kind === 'pin' ? ('include' as const) : ('exclude' as const)
      })),
    ...saved
      .filter(one => types.has(one.entityTypeId) && !kept.has(one.id))
      .map(({ id }) => ({ entity_id: id, mode: 'inherit' as const }))
  ];
};

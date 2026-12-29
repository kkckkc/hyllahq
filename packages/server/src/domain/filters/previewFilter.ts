import type { Access } from '@hyllahq/api-types/permissions';
import { type EntityStatus, entityStatusSchema } from '@hyllahq/api-types/recordBasics';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { ModelLabeller } from '../locales/modelLabels';
import { familyNames } from '../entities/familyNames';
import { asksUnreadableLocale, reachedSearch } from '../entities/searchReach';
import { rootOf } from '../workspace/recordAccess';
import { searchFilterOf } from './filterProblems';

/** The most matches a preview of conditions lists. */
const PREVIEW_SAMPLE = 50;

/** What a filter matches now among the records the user may see, for whoever is editing it. */
export const previewFilter = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  /** What to search among */
  among: {
    entity_type_id: string;
    level?: 'variant';
    within_catalogs?: readonly (readonly string[])[];
  },
  record_filter: RecordFilter,
  nameOf: ModelLabeller,
  /** What to count the matches of one by one */
  counted: readonly RecordFilter[] = record_filter.conditions.map(one => ({
    match: 'all',
    conditions: [one]
  }))
) => {
  if (
    [record_filter, ...counted].some(one => asksUnreadableLocale(access, { record_filter: one }))
  ) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
  }
  const { entities } = db;
  const reached = await reachedSearch(db, access, workspace, { ...among, record_filter });
  const { items, total } = await entities.searchEntities(workspace, {
    ...reached,
    limit: PREVIEW_SAMPLE,
    offset: 0
  });
  // A variant is named by the root of its tree, as on the page of the category
  const roots = new Map(
    await Promise.all(
      items
        .filter(({ entity }) => entity.parent_id !== null)
        .map(async ({ entity }) => [entity.id, (await rootOf(db, entity)).id] as const)
    )
  );
  const [conditionCounts, rootTitles, facets, identifiers] = await Promise.all([
    Promise.all(
      counted.map(
        async one =>
          (
            await entities.searchEntities(workspace, {
              ...reached,
              filter: await searchFilterOf(db, workspace, one),
              limit: 1,
              offset: 0
            })
          ).total
      )
    ),
    entities.entityTitles(workspace, [...new Set(roots.values())], reached),
    entities.countFacets(workspace, reached, ['status']),
    entities.primaryIdentifiersOf(
      workspace,
      items.map(({ entity }) => entity.id),
      reached
    )
  ]);
  const families = await familyNames(db, workspace, among.entity_type_id, nameOf);
  // The facet leaves out what the filter asks of the status itself, where all must hold
  const canHave = (value: EntityStatus) =>
    record_filter.match === 'any' ||
    record_filter.conditions.every(
      one => one.field !== 'status' || one.values.includes(value) === (one.op === 'any_of')
    );
  const countOf = (value: EntityStatus) =>
    canHave(value) ? (facets['status']?.find(one => one.value === value)?.count ?? 0) : 0;
  return {
    /** The search as the user may run it */
    reached,
    total,
    condition_counts: conditionCounts,
    status_counts: Object.fromEntries(
      entityStatusSchema.options.map(value => [value, countOf(value)])
    ) as Record<EntityStatus, number>,
    sample: items.map(({ entity, title }) => ({
      id: entity.id,
      title: roots.has(entity.id) ? (rootTitles.get(roots.get(entity.id)!) ?? title) : title,
      ...(identifiers.has(entity.id) ? { identifier: identifiers.get(entity.id) } : {}),
      family_label: families.get(entity.family_id) ?? ''
    }))
  };
};

import type { CatalogCriterion, CatalogProblem } from '@hyllahq/api-types/catalogsContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { filterProblems, requireWorkingFilter } from './filterProblems';

/** Conditions can be saved when their record types exist and each of them can be used. */
export const requireCriteria = async (
  db: DatabaseAdapter,
  workspace: string,
  criteria: readonly CatalogCriterion[],
  usable = true
) => {
  for (const { entity_type_id, record_filter } of criteria) {
    if ((await db.entities.getEntityType(workspace, entity_type_id)) === null) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'The record type of the conditions was not found'
      });
    }
    if (usable) await requireWorkingFilter(db, workspace, record_filter);
  }
};

/** The conditions that cannot be used, with the record type each is about. */
export const criteriaProblems = async (
  db: DatabaseAdapter,
  workspace: string,
  criteria: readonly CatalogCriterion[] | null | undefined
): Promise<CatalogProblem[]> =>
  (
    await Promise.all(
      (criteria ?? []).map(async ({ entity_type_id, record_filter }) =>
        (
          await filterProblems(db, workspace, record_filter)
        ).map(problem => ({
          ...problem,
          entity_type_id
        }))
      )
    )
  ).flat();

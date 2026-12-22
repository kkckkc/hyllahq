import { completenessScore } from '@hyllahq/api-types/completeness';
import { completenessContract } from '@hyllahq/api-types/completenessContract';
import { localesAnywhere, scopeOf } from '@hyllahq/api-types/permissions';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import type {
  CompletenessOverviewFilter,
  CompletenessOverviewRow
} from './db/completenessDatabase';
import { ALT_MISSING_PREFIX, RULE_MISSING_PREFIX } from './completenessService';
import { readTree } from '../variants/variantTree';
import { isViewable, viewableLocales, viewableValues } from '../workspace/recordAccess';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(completenessContract).$context<Context>().use(enforceAccess);

/**
 * Totals over the records the user can view, at the locales they can read, with their scores. Those
 * who view only some catalogs see only the records in them.
 */
const scoredTotals = async <Row extends CompletenessOverviewRow>(
  context: Context,
  { workspace, ...filter }: { workspace: string } & CompletenessOverviewFilter,
  totals: (workspace: string, filter: CompletenessOverviewFilter) => Promise<Row[]>
) => {
  const { db } = context;
  await requireWorkspace(db, workspace);
  const access = context.event.context.access!;
  const reach = scopeOf(access, 'data.view');
  const readable = localesAnywhere(access, 'data.view');
  const rows = await totals(workspace, {
    ...filter,
    ...(reach === 'all' ? {} : { in_catalogs: reach })
  });
  return {
    cells: rows
      .filter(row => isViewable(readable, row.locale))
      .map(row => ({
        ...row,
        score: completenessScore(row.required, row.filled)
      }))
  };
};

const router = base.router({
  completeness: {
    get: base.completeness.get.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      found(await db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const access = context.event.context.access!;
      const locales = await viewableLocales(db, access, input.workspace, input.id);
      const readable = await viewableValues(db, access, input.workspace, input.id);
      const rows = await db.completeness.listForEntity(input.workspace, input.id);
      return {
        cells: rows
          .filter(row => isViewable(locales, row.locale))
          .map(row => ({
            ...row,
            score: completenessScore(row.required, row.filled),
            missing: row.missing.filter(
              id =>
                id.startsWith(ALT_MISSING_PREFIX) ||
                id.startsWith(RULE_MISSING_PREFIX) ||
                readable(id, row.locale)
            )
          }))
      };
    }),

    forTree: base.completeness.forTree.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      found(await db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const access = context.event.context.access!;
      const tree = await readTree(db, input.workspace, input.id, undefined, access);
      const items = [];
      for (const item of tree.items) {
        const locales = await viewableLocales(db, access, input.workspace, item.id);
        const rows = await db.completeness.listForEntity(input.workspace, item.id);
        items.push({
          id: item.id,
          cells: rows
            .filter(row => isViewable(locales, row.locale))
            .map(({ missing: _missing, ...row }) => ({
              ...row,
              score: completenessScore(row.required, row.filled)
            }))
        });
      }
      return { items };
    }),

    overview: base.completeness.overview.handler(({ input, context }) =>
      scoredTotals(context, input, (workspace, filter) =>
        context.db.completeness.overview(workspace, filter)
      )
    ),

    byFamily: base.completeness.byFamily.handler(({ input, context }) =>
      scoredTotals(context, input, (workspace, filter) =>
        context.db.completeness.overviewByFamily(workspace, filter)
      )
    ),

    byCategory: base.completeness.byCategory.handler(({ input, context }) =>
      scoredTotals(context, input, (workspace, filter) =>
        context.db.completeness.overviewByCategory(workspace, filter)
      )
    )
  }
});

export const createCompletenessHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));

import { completenessScore } from '@hyllahq/api-types/completeness';
import { completenessContract } from '@hyllahq/api-types/completenessContract';
import { localesAnywhere, scopeOf } from '@hyllahq/api-types/permissions';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { isViewable, viewableAttributes, viewableLocales } from '../workspace/recordAccess';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(completenessContract).$context<Context>().use(enforceAccess);

const router = base.router({
  completeness: {
    get: base.completeness.get.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      found(await db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const access = context.event.context.access!;
      const locales = await viewableLocales(db, access, input.workspace, input.id);
      const attributes = await viewableAttributes(db, access, input.workspace, input.id);
      const rows = await db.completeness.listForEntity(input.workspace, input.id);
      return {
        cells: rows
          .filter(row => isViewable(locales, row.locale))
          .map(row => ({
            ...row,
            score: completenessScore(row.required, row.filled),
            missing: row.missing.filter(attributes)
          }))
      };
    }),

    overview: base.completeness.overview.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const access = context.event.context.access!;
      const reach = scopeOf(access, 'data.view');
      const readable = localesAnywhere(access, 'data.view');
      const { workspace, ...filter } = input;
      const rows = await db.completeness.overview(workspace, {
        ...filter,
        ...(reach === 'all' ? {} : { in_catalogs: reach })
      });
      return {
        cells: rows
          .filter(row => isViewable(readable, row.locale))
          .map(row => ({ ...row, score: completenessScore(row.required, row.filled) }))
      };
    })
  }
});

export const createCompletenessHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));

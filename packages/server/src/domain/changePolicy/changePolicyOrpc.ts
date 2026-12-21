import { changePolicyContract } from '@hyllahq/api-types/changePolicyContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { savePolicy } from './changePolicyService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(changePolicyContract).$context<Context>().use(enforceAccess);

export const changePolicyRouter = base.router({
  changePolicy: {
    get: base.changePolicy.get.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return context.db.changePolicy.getPolicy(input.workspace);
    }),

    set: base.changePolicy.set.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, ...policy } = input;
      return context.db.core.transaction(tx =>
        savePolicy(tx, auditContextOf(context.event, workspace), policy)
      );
    })
  }
});

export const createChangePolicyHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(changePolicyRouter, event => ({ db, event: event as AuthenticatedEvent }));

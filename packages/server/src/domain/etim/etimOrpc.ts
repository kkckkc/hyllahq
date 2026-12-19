import { etimContract } from '@hyllahq/api-types/etimContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { ORPCError } from '@orpc/server';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { activateEtimClass, applyEtimFamily } from './etimFeatureService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(etimContract).$context<Context>().use(enforceAccess);

/** A code that is taken is a conflict, not a fault. */
const orConflict = async <T>(work: Promise<T>) => {
  try {
    return await work;
  } catch (error) {
    if (error instanceof DatabaseError && error.code === 'unique') {
      throw new ORPCError('CONFLICT', { message: 'A code of the class is already in use' });
    }
    throw error;
  }
};

const router = base.router({
  etim: {
    activateClass: base.etim.activateClass.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return orConflict(
        context.db.core.transaction(tx =>
          activateEtimClass(tx, auditContextOf(context.event, input.workspace), {
            treeCode: input.tree,
            classCode: input.class_code,
            entityTypeId: input.entity_type_id
          })
        )
      );
    }),
    applyToRecord: base.etim.applyToRecord.handler(async ({ input, context }) =>
      context.db.core.transaction(tx =>
        applyEtimFamily(tx, auditContextOf(context.event, input.workspace), input.id)
      )
    )
  }
});

export const createEtimHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));

import { externalIdentifiersContract } from '@hyllahq/api-types/externalIdentifiersContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { visibleTo } from '../workspace/recordAccess';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { toEntity } from '../entities/entitiesOrpc';
import type { ExternalIdentifierDb } from './db/externalIdentifiersDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(externalIdentifiersContract).$context<Context>().use(enforceAccess);

const toApi = ({ system, id, created_at }: ExternalIdentifierDb) => ({
  system,
  id,
  created_at: created_at.toISOString()
});

const requireEntity = async (db: DatabaseAdapter, workspace: string, id: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.entities.getEntity(workspace, id), 'Entity not found');
};

const identifiers = base.externalIdentifiers;

const router = base.router({
  externalIdentifiers: {
    list: identifiers.list.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const list = await context.db.externalIdentifiers.listForEntity(input.workspace, input.id);
      return list.map(toApi);
    }),

    add: identifiers.add.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const identifier: ExternalIdentifierDb = {
        workspace_id: input.workspace,
        system: input.system,
        id: input.identifier,
        entity_id: input.id,
        created_at: new Date()
      };
      try {
        await context.db.externalIdentifiers.add(identifier);
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'unique') {
          throw new ORPCError('CONFLICT', {
            message: `Identifier is already in use in system ${input.system}`
          });
        }
        throw error;
      }
      return toApi(identifier);
    }),

    remove: identifiers.remove.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const removed = await context.db.externalIdentifiers.remove(
        input.workspace,
        input.id,
        input.system,
        input.identifier
      );
      if (!removed) throw new ORPCError('NOT_FOUND', { message: 'Identifier not found' });
      return { ok: true };
    }),

    lookup: identifiers.lookup.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const entityId = found(
        await context.db.externalIdentifiers.findEntityId(
          input.workspace,
          input.system,
          input.identifier
        ),
        'Identifier not found'
      );
      const entity = found(
        await context.db.entities.getEntity(input.workspace, entityId),
        'Entity not found'
      );
      // What cannot be seen is not found
      const visible = await visibleTo(context.db, context.event.context.access!, [entity]);
      if (visible.length === 0)
        throw new ORPCError('NOT_FOUND', { message: 'Identifier not found' });
      return toEntity(entity);
    })
  }
});

export const createExternalIdentifiersHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));

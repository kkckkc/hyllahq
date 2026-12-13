import { recordRelationChange } from './relationHistory';
import { randomUUID } from 'node:crypto';
import { relationsContract } from '@hyllahq/api-types/relationsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { valueReachesOf, visibleTo } from '../workspace/recordAccess';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { toEntity } from '../entities/entitiesOrpc';
import { readTitles } from '../variants/variantTree';
import type { RelationDb, RelationTypeDb } from './db/relationsDatabase';
import {
  isEntityTypeAllowed,
  validateRelationData,
  wouldCreateRelationCycle
} from './relationRules';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const historyContext = (context: Context, workspaceId: string) => ({
  workspaceId,
  actor: context.event.context.user.id
});

const base = implement(relationsContract).$context<Context>().use(enforceAccess);

const toType = ({ workspace_id, created_at, ...type }: RelationTypeDb) => ({
  ...type,
  workspace: workspace_id,
  created_at: created_at.toISOString()
});

const toRelation = ({
  workspace_id,
  source_entity_id,
  target_entity_id,
  created_at,
  ...relation
}: RelationDb) => ({
  ...relation,
  workspace: workspace_id,
  source_id: source_entity_id,
  target_id: target_entity_id,
  created_at: created_at.toISOString()
});

const requireType = async (db: DatabaseAdapter, workspace: string, code: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.relations.getType(workspace, code), 'Relation type not found');
};

const requireRelation = async (db: DatabaseAdapter, workspace: string, id: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.relations.getRelation(workspace, id), 'Relation not found');
};

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** An unknown reference is the caller's mistake; a still referenced row is a conflict. */
const orForeign = async <T>(promise: Promise<T>, error: ORPCError<string, unknown>): Promise<T> => {
  try {
    return await promise;
  } catch (caught) {
    if (caught instanceof DatabaseError && caught.code === 'foreign') throw error;
    throw caught;
  }
};

/** The code of the entity's type, after checking that the entity exists. */
const entityTypeCode = async (db: DatabaseAdapter, workspace: string, entityId: string) => {
  const entity = await db.entities.getEntity(workspace, entityId);
  if (!entity) throw badRequest(`Entity ${entityId} not found`);
  const type = found(
    await db.entities.getEntityType(workspace, entity.entity_type_id),
    'Entity type not found'
  );
  return type.code;
};

const router = base.router({
  relationTypes: {
    list: base.relationTypes.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.relations.listTypes(input.workspace)).map(toType);
    }),

    create: base.relationTypes.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const keys = input.fields.map(field => field.key);
      if (new Set(keys).size !== keys.length) throw badRequest('Field keys must be unique');
      for (const code of [...input.source_entity_types, ...input.target_entity_types]) {
        if (!(await context.db.entities.getEntityTypeByCode(input.workspace, code))) {
          throw badRequest(`Entity type '${code}' not found`);
        }
      }
      const type: RelationTypeDb = {
        workspace_id: input.workspace,
        code: input.code,
        label: input.label,
        source_label: input.source_label ?? input.label,
        target_label: input.target_label ?? input.label,
        source_entity_types: input.source_entity_types,
        target_entity_types: input.target_entity_types,
        fields: input.fields,
        unique_endpoint_pair: input.unique_endpoint_pair,
        acyclic: input.acyclic,
        sort_order: (await context.db.relations.listTypes(input.workspace)).length,
        created_at: new Date()
      };
      await orConflict(context.db.relations.createType(type), 'Relation type');
      return toType(type);
    }),

    update: base.relationTypes.update.handler(async ({ input, context }) => {
      const existing = await requireType(context.db, input.workspace, input.type);
      const updated = {
        ...existing,
        label: input.label ?? existing.label,
        source_label: input.source_label ?? existing.source_label,
        target_label: input.target_label ?? existing.target_label,
        sort_order: input.sort_order ?? existing.sort_order
      };
      await context.db.relations.updateType(updated);
      return toType(updated);
    }),

    delete: base.relationTypes.delete.handler(async ({ input, context }) => {
      await requireType(context.db, input.workspace, input.type);
      await orForeign(
        context.db.relations.deleteType(input.workspace, input.type),
        new ORPCError('CONFLICT', {
          message: 'The relation type still has relations'
        })
      );
      return { ok: true };
    })
  },

  relations: {
    listForEntity: base.relations.listForEntity.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const relations = await context.db.relations.listForEntity(input.workspace, input.id);
      const otherIds = relations.map(relation =>
        relation.source_entity_id === input.id
          ? relation.target_entity_id
          : relation.source_entity_id
      );
      const { access } = context.event.context;
      const loaded = await Promise.all(
        otherIds.map(id => context.db.entities.getEntity(input.workspace, id))
      );
      const present = loaded.flatMap(entity => (entity ? [entity] : []));
      const seen = new Set((await visibleTo(context.db, access!, present)).map(e => e.id));
      const titled = otherIds.filter(id => seen.has(id));
      const titles = await readTitles(
        context.db,
        input.workspace,
        titled,
        await valueReachesOf(context.db, access!, input.workspace, titled)
      );
      const result = [];
      for (const relation of relations) {
        const outgoing = relation.source_entity_id === input.id;
        const otherId = outgoing ? relation.target_entity_id : relation.source_entity_id;
        const other = found(
          await context.db.entities.getEntity(input.workspace, otherId),
          'Entity not found'
        );
        // The other end is out of reach: that the relation exists is shown, not what it points to
        const restricted = !seen.has(otherId);
        result.push({
          relation: toRelation(relation),
          direction: outgoing ? ('outgoing' as const) : ('incoming' as const),
          other_id: otherId,
          restricted,
          other: restricted ? null : toEntity(other),
          other_title: restricted ? '' : (titles.get(otherId) ?? other.id)
        });
      }
      return result;
    }),

    create: base.relations.create.handler(async ({ input, context }) => {
      const type = await requireType(context.db, input.workspace, input.type_code);
      if (input.source_id === input.target_id) {
        throw badRequest('An entity cannot be related to itself');
      }
      const invalid = validateRelationData(type.fields, input.data);
      if (invalid) throw badRequest(invalid);

      return context.db.core.transaction(async db => {
        const sourceType = await entityTypeCode(db, input.workspace, input.source_id);
        const targetType = await entityTypeCode(db, input.workspace, input.target_id);
        if (!isEntityTypeAllowed(type.source_entity_types, sourceType)) {
          throw badRequest(`A '${sourceType}' cannot be the source of '${type.code}'`);
        }
        if (!isEntityTypeAllowed(type.target_entity_types, targetType)) {
          throw badRequest(`A '${targetType}' cannot be the target of '${type.code}'`);
        }

        if (type.unique_endpoint_pair || type.acyclic) {
          const existing = await db.relations.listByType(input.workspace, type.code);
          if (
            type.unique_endpoint_pair &&
            existing.some(
              relation =>
                relation.source_entity_id === input.source_id &&
                relation.target_entity_id === input.target_id
            )
          ) {
            throw new ORPCError('CONFLICT', {
              message: 'The entities are already related'
            });
          }
          if (
            type.acyclic &&
            wouldCreateRelationCycle(existing, input.source_id, input.target_id)
          ) {
            throw badRequest('The relation would make a cycle');
          }
        }

        const relation: RelationDb = {
          workspace_id: input.workspace,
          id: randomUUID(),
          type_code: type.code,
          source_entity_id: input.source_id,
          target_entity_id: input.target_id,
          data: input.data,
          sort_order: input.sort_order,
          created_at: new Date()
        };
        await db.relations.createRelation(relation);
        await recordRelationChange(
          db,
          historyContext(context, input.workspace),
          undefined,
          relation
        );
        return toRelation(relation);
      });
    }),

    update: base.relations.update.handler(async ({ input, context }) => {
      const existing = await requireRelation(context.db, input.workspace, input.id);
      const type = found(
        await context.db.relations.getType(input.workspace, existing.type_code),
        'Relation type not found'
      );
      const data = input.data ?? existing.data;
      const invalid = validateRelationData(type.fields, data);
      if (invalid) throw badRequest(invalid);
      const updated = {
        ...existing,
        data,
        sort_order: input.sort_order ?? existing.sort_order
      };
      await context.db.core.transaction(async tx => {
        await tx.relations.updateRelation(updated);
        await recordRelationChange(tx, historyContext(context, input.workspace), existing, updated);
      });
      return toRelation(updated);
    }),

    delete: base.relations.delete.handler(async ({ input, context }) => {
      const existing = await requireRelation(context.db, input.workspace, input.id);
      await context.db.core.transaction(async tx => {
        await tx.relations.deleteRelation(input.workspace, input.id);
        await recordRelationChange(
          tx,
          historyContext(context, input.workspace),
          existing,
          undefined
        );
      });
      return { ok: true };
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as relationsRouter };

export const createRelationsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));

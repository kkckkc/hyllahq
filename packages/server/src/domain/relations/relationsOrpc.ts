import { openChangeSet } from '../history/historyService';
import {
  createRelationChecked,
  deleteRelationChecked,
  updateRelationChecked,
  RelationRuleError
} from './relationService';
import { relationsContract } from '@hyllahq/api-types/relationsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { requireRecordRight, valueReachesOf, visibleTo } from '../workspace/recordAccess';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { toEntity } from '../entities/entitiesOrpc';
import { readMainImages } from '../entities/mainImages';
import { readTitles } from '../variants/variantTree';
import type { RelationDb, RelationTypeDb } from './db/relationsDatabase';
import { validateRelationData } from './relationRules';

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

export const listEntityRelations = async (
  db: DatabaseAdapter,
  access: import('@hyllahq/api-types/permissions').Access,
  workspace: string,
  id: string
) => {
  const relations = await db.relations.listForEntity(workspace, id);
  const otherIds = relations.map(relation =>
    relation.source_entity_id === id ? relation.target_entity_id : relation.source_entity_id
  );
  const loaded = await Promise.all(otherIds.map(id => db.entities.getEntity(workspace, id)));
  const present = loaded.flatMap(entity => (entity ? [entity] : []));
  const seen = new Set((await visibleTo(db, access, present)).map(e => e.id));
  const titled = otherIds.filter(id => seen.has(id));
  const titles = await readTitles(
    db,
    workspace,
    titled,
    await valueReachesOf(db, access, workspace, titled)
  );
  const images = await readMainImages(db, workspace, titled);
  const result = [];
  for (const relation of relations) {
    const outgoing = relation.source_entity_id === id;
    const otherId = outgoing ? relation.target_entity_id : relation.source_entity_id;
    const other = found(await db.entities.getEntity(workspace, otherId), 'Entity not found');
    // The other end is out of reach: that the relation exists is shown, not what it points to
    const restricted = !seen.has(otherId);
    result.push({
      relation: toRelation(relation),
      direction: outgoing ? ('outgoing' as const) : ('incoming' as const),
      other_id: otherId,
      restricted,
      other: restricted ? null : toEntity(other),
      other_title: restricted ? '' : (titles.get(otherId) ?? other.id),
      ...(images.has(otherId) ? { other_image: images.get(otherId) } : {})
    });
  }
  return result;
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
      return listEntityRelations(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
    }),

    create: base.relations.create.handler(async ({ input, context }) => {
      const type = await requireType(context.db, input.workspace, input.type_code);
      if (input.source_id === input.target_id) {
        throw badRequest('An entity cannot be related to itself');
      }
      const invalid = validateRelationData(type.fields, input.data);
      if (invalid) throw badRequest(invalid);

      return context.db.core.transaction(async db => {
        try {
          return toRelation(
            await createRelationChecked(
              db,
              {
                ...historyContext(context, input.workspace),
                changeSet: await openChangeSet(db, historyContext(context, input.workspace))
              },
              type,
              input
            )
          );
        } catch (error) {
          if (!(error instanceof RelationRuleError)) throw error;
          if (error.kind === 'conflict')
            throw new ORPCError('CONFLICT', { message: error.message });
          if (error.kind === 'not_found')
            throw new ORPCError('NOT_FOUND', { message: error.message });
          throw badRequest(error.message);
        }
      });
    }),

    update: base.relations.update.handler(async ({ input, context }) =>
      context.db.core.transaction(async tx => {
        const writer = historyContext(context, input.workspace);
        const changeSet = await openChangeSet(tx, writer);
        const existing = await requireRelation(tx, input.workspace, input.id);
        for (const id of [existing.source_entity_id, existing.target_entity_id]) {
          await requireRecordRight(
            tx,
            context.event.context.access!,
            input.workspace,
            id,
            'data.edit',
            true
          );
        }
        try {
          return toRelation(
            await updateRelationChecked(tx, { ...writer, changeSet }, existing, input)
          );
        } catch (error) {
          if (!(error instanceof RelationRuleError)) throw error;
          throw error.kind === 'not_found'
            ? new ORPCError('NOT_FOUND', { message: error.message })
            : badRequest(error.message);
        }
      })
    ),

    delete: base.relations.delete.handler(async ({ input, context }) =>
      context.db.core.transaction(async tx => {
        const writer = historyContext(context, input.workspace);
        const changeSet = await openChangeSet(tx, writer);
        const existing = await requireRelation(tx, input.workspace, input.id);
        for (const id of [existing.source_entity_id, existing.target_entity_id]) {
          await requireRecordRight(
            tx,
            context.event.context.access!,
            input.workspace,
            id,
            'data.edit',
            true
          );
        }
        await deleteRelationChecked(tx, { ...writer, changeSet }, existing);
        return { ok: true };
      })
    )
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as relationsRouter };

export const createRelationsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));

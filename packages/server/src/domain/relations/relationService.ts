import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import type { ChangeSetHandle } from '../history/historyService';
import type { RelationDb, RelationTypeDb } from './db/relationsDatabase';
import { recordRelationChange } from './relationHistory';
import {
  isEntityTypeAllowed,
  validateRelationData,
  wouldCreateRelationCycle
} from './relationRules';

/** A relation the type does not allow; `conflict` when the entities are already related. */
export class RelationRuleError extends Error {
  constructor(
    readonly kind: 'invalid' | 'conflict' | 'not_found',
    message: string
  ) {
    super(message);
  }
}

const entityTypeCode = async (db: DatabaseAdapter, workspace: string, entityId: string) => {
  const entity = await db.entities.getEntity(workspace, entityId);
  if (!entity) throw new RelationRuleError('invalid', `Entity ${entityId} not found`);
  const type = await db.entities.getEntityType(workspace, entity.entity_type_id);
  if (!type) throw new RelationRuleError('not_found', 'Entity type not found');
  return type.code;
};

/**
 * Throws a `RelationRuleError` unless the type allows the relation: the entities differ, the data
 * fits the fields, the entity types are allowed, the pair is not related yet when the type says
 * so, and no cycle arises. Call with the type from `getTypeForUse`.
 */
export const requireAllowedRelation = async (
  db: DatabaseAdapter,
  workspace: string,
  type: RelationTypeDb,
  input: { source_id: string; target_id: string; data: RelationDb['data'] }
) => {
  if (input.source_id === input.target_id) {
    throw new RelationRuleError('invalid', 'An entity cannot be related to itself');
  }
  const invalid = validateRelationData(type.fields, input.data);
  if (invalid) throw new RelationRuleError('invalid', invalid);

  const sourceType = await entityTypeCode(db, workspace, input.source_id);
  const targetType = await entityTypeCode(db, workspace, input.target_id);
  if (!isEntityTypeAllowed(type.source_entity_types, sourceType)) {
    throw new RelationRuleError(
      'invalid',
      `A '${sourceType}' cannot be the source of '${type.code}'`
    );
  }
  if (!isEntityTypeAllowed(type.target_entity_types, targetType)) {
    throw new RelationRuleError(
      'invalid',
      `A '${targetType}' cannot be the target of '${type.code}'`
    );
  }

  if (type.unique_endpoint_pair || type.acyclic) {
    const existing = await db.relations.listByType(workspace, type.code);
    if (
      type.unique_endpoint_pair &&
      existing.some(
        relation =>
          relation.source_entity_id === input.source_id &&
          relation.target_entity_id === input.target_id
      )
    ) {
      throw new RelationRuleError('conflict', 'The entities are already related');
    }
    if (type.acyclic && wouldCreateRelationCycle(existing, input.source_id, input.target_id)) {
      throw new RelationRuleError('invalid', 'The relation would make a cycle');
    }
  }
};

/**
 * Relates two entities after checking the rules of the type, which is read again, as it can have
 * changed since. Call in the transaction that records the change. Throws a `RelationRuleError`.
 */
export const createRelationChecked = async (
  db: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet?: ChangeSetHandle },
  { code }: Pick<RelationTypeDb, 'code'>,
  input: {
    id?: string;
    source_id: string;
    target_id: string;
    data: RelationDb['data'];
    sort_order: number;
  }
): Promise<RelationDb> => {
  const workspace = context.workspaceId;
  const type = await db.relations.getTypeForUse(workspace, code);
  if (!type) throw new RelationRuleError('not_found', 'Relation type not found');
  await requireAllowedRelation(db, workspace, type, input);

  const relation: RelationDb = {
    workspace_id: workspace,
    id: input.id ?? randomUUID(),
    type_code: type.code,
    source_entity_id: input.source_id,
    target_entity_id: input.target_id,
    data: input.data,
    sort_order: input.sort_order,
    created_at: new Date()
  };
  await db.relations.createRelation(relation);
  await recordRelationChange(db, context, undefined, relation);
  return relation;
};

export const updateRelationChecked = async (
  db: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet?: ChangeSetHandle },
  existing: RelationDb,
  input: { data?: RelationDb['data'] | undefined; sort_order?: number | undefined }
) => {
  const type = await db.relations.getTypeForUse(context.workspaceId, existing.type_code);
  if (!type) throw new RelationRuleError('not_found', 'Relation type not found');
  const data = input.data ?? existing.data;
  const invalid = validateRelationData(type.fields, data);
  if (invalid) throw new RelationRuleError('invalid', invalid);
  const updated = { ...existing, data, sort_order: input.sort_order ?? existing.sort_order };
  await db.relations.updateRelation(updated);
  await recordRelationChange(db, context, existing, updated);
  return updated;
};

export const deleteRelationChecked = async (
  db: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet?: ChangeSetHandle },
  existing: RelationDb
) => {
  await db.relations.deleteRelation(context.workspaceId, existing.id);
  await recordRelationChange(db, context, existing, undefined);
};

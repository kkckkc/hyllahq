import type { RelationField } from '@hyllahq/api-types/relationsContract';

export type RelationData = Record<string, number | string | boolean>;

export type RelationTypeDb = {
  workspace_id: string;
  code: string;
  label: string;
  source_label: string;
  target_label: string;
  /** Entity type codes; empty means any. */
  source_entity_types: string[];
  target_entity_types: string[];
  fields: RelationField[];
  unique_endpoint_pair: boolean;
  acyclic: boolean;
  sort_order: number;
  created_at: Date;
};

export type RelationDb = {
  workspace_id: string;
  id: string;
  type_code: string;
  source_entity_id: string;
  target_entity_id: string;
  data: RelationData;
  sort_order: number;
  created_at: Date;
};

/**
 * Errors are DatabaseErrors: `unique` for a taken code, `foreign` for an unknown type or entity or
 * for deleting a type that still has relations, `check` for a relation from an entity to itself.
 */
export type RelationsDatabase = {
  listTypes(workspaceId: string): Promise<RelationTypeDb[]>;
  getType(workspaceId: string, code: string): Promise<RelationTypeDb | null>;
  createType(type: RelationTypeDb): Promise<void>;
  /** Only labels and order change. */
  updateType(
    type: Pick<
      RelationTypeDb,
      'workspace_id' | 'code' | 'label' | 'source_label' | 'target_label' | 'sort_order'
    >
  ): Promise<void>;
  /** Whether the type existed. */
  deleteType(workspaceId: string, code: string): Promise<boolean>;

  getRelation(workspaceId: string, id: string): Promise<RelationDb | null>;
  createRelation(relation: RelationDb): Promise<void>;
  updateRelation(
    relation: Pick<RelationDb, 'workspace_id' | 'id' | 'data' | 'sort_order'>
  ): Promise<void>;
  /** Whether the relation existed. */
  deleteRelation(workspaceId: string, id: string): Promise<boolean>;

  /** Relations with the entity at either end, by type order, then sort order. */
  listForEntity(workspaceId: string, entityId: string): Promise<RelationDb[]>;
  /** All relations of one type, for cycle and uniqueness checks. */
  listByType(workspaceId: string, typeCode: string): Promise<RelationDb[]>;
};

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

/** How many relations of a type have an entity of an entity type at one end. */
export type RelationEndCount = {
  side: 'source' | 'target';
  /** The entity type. */
  code: string;
  label: string;
  count: number;
};

/**
 * Errors are DatabaseErrors: `unique` for a taken code, `foreign` for an unknown type or entity or
 * for deleting a type that still has relations, `check` for a relation from an entity to itself.
 */
export type RelationsDatabase = {
  listTypes(workspaceId: string): Promise<RelationTypeDb[]>;
  getType(workspaceId: string, code: string): Promise<RelationTypeDb | null>;
  /**
   * Reads the type and keeps it from changing until the transaction ends. Call before writing a
   * relation that is checked against it.
   */
  getTypeForUse(workspaceId: string, code: string): Promise<RelationTypeDb | null>;
  /** Reads the type and keeps relations of it from being written until the transaction ends. */
  getTypeForUpdate(workspaceId: string, code: string): Promise<RelationTypeDb | null>;
  createType(type: RelationTypeDb): Promise<void>;
  updateType(type: Omit<RelationTypeDb, 'created_at'>): Promise<void>;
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
  /** The entity types at both ends of the relations of one type. */
  countEnds(workspaceId: string, typeCode: string): Promise<RelationEndCount[]>;
};

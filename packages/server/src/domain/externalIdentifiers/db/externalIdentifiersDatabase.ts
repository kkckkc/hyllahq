export type ExternalIdentifierDb = {
  workspace_id: string;
  system: string;
  id: string;
  entity_id: string;
  created_at: Date;
};

export type ExternalIdentifiersDatabase = {
  listForEntity(workspaceId: string, entityId: string): Promise<ExternalIdentifierDb[]>;
  /** The identifiers of these entities, ordered by entity, system and id. */
  listForEntities(
    workspaceId: string,
    entityIds: readonly string[]
  ): Promise<ExternalIdentifierDb[]>;
  /** Throws a DatabaseError with code `unique` when the id is taken in its system, `foreign` for an unknown entity. */
  add(identifier: ExternalIdentifierDb): Promise<void>;
  /** Whether the identifier existed on the entity. */
  remove(workspaceId: string, entityId: string, system: string, id: string): Promise<boolean>;
  /** The entity holding the identifier, at any variant level. */
  findEntityId(workspaceId: string, system: string, id: string): Promise<string | null>;
};

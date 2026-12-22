import type { DatabaseAdapter } from '../database';

/** Lets the records of an entity type have identifiers in these systems, of any text. */
export const allowIdentifiers = async (
  db: DatabaseAdapter,
  entityTypeId: string,
  ...systems: string[]
) => {
  for (const code of systems) {
    await db.entities.createIdentifierType({
      workspace_id: 'default',
      entity_type_id: entityTypeId,
      code,
      label: code,
      format: 'text'
    });
  }
};

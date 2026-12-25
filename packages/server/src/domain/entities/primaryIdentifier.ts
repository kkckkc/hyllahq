import { canBePrimaryIdentifier, type PrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { requireNotHidden } from './attributeSets';
import { appliesToType } from './entityListValues';

/** The primary identifier of an entity type, or null when its records are shown by id. */
export const primaryIdentifierOf = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string
) =>
  (await db.entities.listPrimaryIdentifiers(workspace)).find(
    ({ entity_type_id }) => entity_type_id === entityTypeId
  )?.identifier ?? null;

const identifies = (attribute: AttributeDb, entityTypeId: string) =>
  canBePrimaryIdentifier(attribute) && appliesToType(attribute, entityTypeId);

/** Refuses an attribute that cannot identify the records of the type. Run in a transaction. */
export const requireUsableIdentifier = async (
  tx: DatabaseAdapter,
  workspace: string,
  entityTypeId: string,
  identifier: PrimaryIdentifier
) => {
  if (identifier.kind === 'identifier_type') {
    if (!(await tx.entities.lockIdentifierType(workspace, entityTypeId, identifier.code))) {
      throw new ORPCError('BAD_REQUEST', { message: 'Identifier type not found' });
    }
    return;
  }
  // Locked, so that it cannot stop being usable before this is saved
  const attribute = await tx.attributes.getAttributeForUpdate(workspace, identifier.attribute_id);
  if (!attribute) throw new ORPCError('BAD_REQUEST', { message: 'Attribute not found' });
  if (!identifies(attribute, entityTypeId)) {
    throw new ORPCError('BAD_REQUEST', {
      message:
        'The primary identifier must be a text attribute that refuses duplicate values, has no locales or channels and applies to the whole entity type'
    });
  }
  await requireNotHidden(tx, workspace, entityTypeId, identifier.attribute_id);
};

/** Why an attribute that identifies the records of an entity type cannot change like this. */
export const primaryIdentifierProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  current: AttributeDb,
  next: AttributeDb
) => {
  const broken = (await db.entities.listPrimaryIdentifiers(workspace)).filter(
    ({ entity_type_id, identifier }) =>
      identifier.kind === 'attribute' &&
      identifier.attribute_id === current.id &&
      // One a plugin already made unusable can still be changed
      identifies(current, entity_type_id) &&
      !identifies(next, entity_type_id)
  );
  for (const { entity_type_id } of broken) {
    const entityType = await db.entities.getEntityType(workspace, entity_type_id);
    // Nobody can choose another one for the type of a plugin, so it does not hold the attribute
    if (entityType === null || entityType.plugin !== null) continue;
    return `The attribute is the primary identifier of the entity type '${entityType.code}', so it must stay a unique text without locales or channels that applies to the type`;
  }
  return null;
};

export const requireStaysPrimary = async (
  tx: DatabaseAdapter,
  workspace: string,
  current: AttributeDb,
  next: AttributeDb
) => {
  const message = await primaryIdentifierProblem(tx, workspace, current, next);
  if (message !== null) throw new ORPCError('CONFLICT', { message });
};

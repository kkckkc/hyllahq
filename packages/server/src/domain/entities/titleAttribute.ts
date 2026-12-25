import { canBeTitleAttribute } from '@hyllahq/api-types/titleAttribute';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { requireNotHidden } from './attributeSets';
import { appliesToType } from './entityListValues';

/** The title attribute chosen for an entity type, or null when titles are picked automatically. */
export const titleAttributeOf = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string
) =>
  (await db.entities.listTitleAttributes(workspace)).find(
    ({ entity_type_id }) => entity_type_id === entityTypeId
  )?.attribute_id ?? null;

const names = (attribute: AttributeDb, entityTypeId: string) =>
  canBeTitleAttribute(attribute) && appliesToType(attribute, entityTypeId);

/** Refuses an attribute that cannot name the records of the type. Run in a transaction. */
export const requireUsableTitle = async (
  tx: DatabaseAdapter,
  workspace: string,
  entityTypeId: string,
  attributeId: string
) => {
  // Locked, so that it cannot stop being usable before this is saved
  const attribute = await tx.attributes.getAttributeForUpdate(workspace, attributeId);
  if (!attribute) throw new ORPCError('BAD_REQUEST', { message: 'Attribute not found' });
  if (!names(attribute, entityTypeId)) {
    throw new ORPCError('BAD_REQUEST', {
      message:
        'The title attribute must be a text attribute that is not archived and applies to the whole entity type'
    });
  }
  await requireNotHidden(tx, workspace, entityTypeId, attributeId);
};

/** Why an attribute that names the records of an entity type cannot change like this. */
export const titleAttributeProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  current: AttributeDb,
  next: AttributeDb
) => {
  const broken = (await db.entities.listTitleAttributes(workspace)).filter(
    ({ entity_type_id, attribute_id }) =>
      attribute_id === current.id &&
      // One a plugin already made unusable can still be changed
      names(current, entity_type_id) &&
      !names(next, entity_type_id)
  );
  for (const { entity_type_id } of broken) {
    const entityType = await db.entities.getEntityType(workspace, entity_type_id);
    // Nobody can choose another one for the type of a plugin, so it does not hold the attribute
    if (entityType === null || entityType.plugin !== null) continue;
    return `The attribute is the title attribute of the entity type '${entityType.code}', so it must stay a text that is not archived and applies to the type`;
  }
  return null;
};

export const requireStaysTitle = async (
  tx: DatabaseAdapter,
  workspace: string,
  current: AttributeDb,
  next: AttributeDb
) => {
  const message = await titleAttributeProblem(tx, workspace, current, next);
  if (message !== null) throw new ORPCError('CONFLICT', { message });
};

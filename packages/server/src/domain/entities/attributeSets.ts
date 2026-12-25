import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { GroupLinkDb, HiddenAttributeDb } from './db/entitiesDatabase';
import { effectiveAttributeIds, type MembershipLike } from './familyRules';

/** What decides which attributes the records of a workspace have. */
export type AttributeSetModel = {
  typeLinks: readonly GroupLinkDb[];
  familyLinks: readonly GroupLinkDb[];
  hidden: readonly HiddenAttributeDb[];
  memberships: MembershipLike[];
};

export const loadAttributeSetModel = async (
  db: DatabaseAdapter,
  workspace: string
): Promise<AttributeSetModel> => {
  const [typeLinks, familyLinks, hidden, memberships] = await Promise.all([
    db.entities.listEntityTypeGroups(workspace),
    db.entities.listFamilyGroups(workspace),
    db.entities.listHiddenAttributes(workspace),
    db.attributes.listMemberships(workspace)
  ]);
  return { typeLinks, familyLinks, hidden, memberships };
};

/** The attributes of a family of the type, or without a family those of the type's base groups. */
export const attributeIdsOf = (
  { typeLinks, familyLinks, hidden, memberships }: AttributeSetModel,
  entityTypeId: string,
  familyId: string | null
) => {
  const own = (links: readonly GroupLinkDb[], id: string | null) =>
    links.filter(link => link.owner_id === id).map(link => link.group_id);
  return effectiveAttributeIds(
    own(typeLinks, entityTypeId),
    own(familyLinks, familyId),
    memberships,
    hidden.filter(row => row.entity_type_id === entityTypeId).map(row => row.attribute_id)
  );
};

/** The attributes the entity type hides. */
export const hiddenAttributeIdsOf = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string
) =>
  (await db.entities.listHiddenAttributes(workspace))
    .filter(({ entity_type_id }) => entity_type_id === entityTypeId)
    .map(({ attribute_id }) => attribute_id);

/** Refuses an attribute that the entity type hides. */
export const requireNotHidden = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string,
  attributeId: string
) => {
  if ((await hiddenAttributeIdsOf(db, workspace, entityTypeId)).includes(attributeId)) {
    throw new ORPCError('BAD_REQUEST', { message: 'The attribute is hidden for the entity type' });
  }
};

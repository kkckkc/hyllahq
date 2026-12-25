import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type {
  FamilyHiddenAttributeDb,
  GroupLinkDb,
  HiddenAttributeDb
} from './db/entitiesDatabase';
import { effectiveAttributeIds, type MembershipLike } from './familyRules';

/** What decides which attributes the records of a workspace have. */
export type AttributeSetModel = {
  typeLinks: readonly GroupLinkDb[];
  familyLinks: readonly GroupLinkDb[];
  hidden: readonly HiddenAttributeDb[];
  familyHidden: readonly FamilyHiddenAttributeDb[];
  memberships: MembershipLike[];
};

export const loadAttributeSetModel = async (
  db: DatabaseAdapter,
  workspace: string
): Promise<AttributeSetModel> => {
  const [typeLinks, familyLinks, hidden, familyHidden, memberships] = await Promise.all([
    db.entities.listEntityTypeGroups(workspace),
    db.entities.listFamilyGroups(workspace),
    db.entities.listHiddenAttributes(workspace),
    db.entities.listFamilyHiddenAttributes(workspace),
    db.attributes.listMemberships(workspace)
  ]);
  return { typeLinks, familyLinks, hidden, familyHidden, memberships };
};

const groupsOf = (links: readonly GroupLinkDb[], ownerId: string | null) =>
  links.filter(link => link.owner_id === ownerId).map(link => link.group_id);

/** The groups of a family in the order they are shown: the type's, then its own, each once. */
export const groupIdsOf = (
  { typeLinks, familyLinks }: AttributeSetModel,
  entityTypeId: string,
  familyId: string | null
) => [...new Set([...groupsOf(typeLinks, entityTypeId), ...groupsOf(familyLinks, familyId)])];

/** The attributes of a family of the type, or without a family those of the type's base groups. */
export const attributeIdsOf = (
  { typeLinks, familyLinks, hidden, familyHidden, memberships }: AttributeSetModel,
  entityTypeId: string,
  familyId: string | null
) => {
  return effectiveAttributeIds(
    groupsOf(typeLinks, entityTypeId),
    groupsOf(familyLinks, familyId),
    memberships,
    [
      ...hidden.filter(row => row.entity_type_id === entityTypeId),
      ...familyHidden.filter(row => row.family_id === familyId)
    ].map(row => row.attribute_id)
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

/** The attributes the family itself hides, besides those of its entity type. */
export const familyHiddenAttributeIdsOf = async (
  db: DatabaseAdapter,
  workspace: string,
  familyId: string
) =>
  (await db.entities.listFamilyHiddenAttributes(workspace))
    .filter(({ family_id }) => family_id === familyId)
    .map(({ attribute_id }) => attribute_id);

/** Refuses attributes that a family of the entity type hides, for uses that concern every family. */
export const requireShownInFamilies = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string,
  attributeIds: readonly string[]
) => {
  const hidden = (await db.entities.listFamilyHiddenAttributes(workspace)).filter(row =>
    attributeIds.includes(row.attribute_id)
  );
  if (hidden.length === 0) return;
  for (const { id, label } of await db.entities.listFamilies(workspace, entityTypeId)) {
    const row = hidden.find(({ family_id }) => family_id === id);
    if (!row) continue;
    const attribute = await db.attributes.getAttribute(workspace, row.attribute_id);
    throw new ORPCError('BAD_REQUEST', {
      message: `The attribute '${attribute?.code}' is hidden for the family '${label}'`
    });
  }
};

/** Refuses an attribute that the entity type or one of its families hides. */
export const requireNotHidden = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string,
  attributeId: string
) => {
  if ((await hiddenAttributeIdsOf(db, workspace, entityTypeId)).includes(attributeId)) {
    throw new ORPCError('BAD_REQUEST', { message: 'The attribute is hidden for the entity type' });
  }
  await requireShownInFamilies(db, workspace, entityTypeId, [attributeId]);
};

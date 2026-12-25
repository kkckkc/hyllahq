export type MembershipLike = { attribute_id: string; group_id: string };
export type RequirementLike = { channel: string; attribute_id: string };

/**
 * The attributes of a family: its base groups plus its own groups, de-duplicated, since an
 * attribute can be in several groups. Those the entity type hides are left out, whichever group
 * they come from. The order follows the group order, then membership order.
 */
export const effectiveAttributeIds = (
  baseGroupIds: string[],
  familyGroupIds: string[],
  memberships: MembershipLike[],
  hiddenIds: readonly string[]
) => {
  const hidden = new Set(hiddenIds);
  const groups = new Set([...baseGroupIds, ...familyGroupIds]);
  const seen = new Set<string>();
  for (const { attribute_id, group_id } of memberships) {
    if (groups.has(group_id) && !hidden.has(attribute_id)) seen.add(attribute_id);
  }
  return [...seen];
};

const keyOf = (r: RequirementLike) => `${r.channel}\u0000${r.attribute_id}`;

/**
 * A family's requirements are the union of its entity type's and its own. There is no way to mark
 * an attribute optional, so a family can tighten a requirement but never loosen it. A requirement
 * that comes from the type is flagged as inherited.
 */
export const effectiveRequirements = (
  typeReqs: RequirementLike[],
  familyReqs: RequirementLike[]
) => {
  const result = new Map<string, RequirementLike & { inherited: boolean }>();
  for (const r of typeReqs) {
    result.set(keyOf(r), {
      channel: r.channel,
      attribute_id: r.attribute_id,
      inherited: true
    });
  }
  for (const r of familyReqs) {
    if (!result.has(keyOf(r))) {
      result.set(keyOf(r), {
        channel: r.channel,
        attribute_id: r.attribute_id,
        inherited: false
      });
    }
  }
  return [...result.values()].sort(
    (a, b) => a.channel.localeCompare(b.channel) || a.attribute_id.localeCompare(b.attribute_id)
  );
};

/** The requirements a family may set itself: those the type already requires are dropped. */
export const withoutInherited = (typeReqs: RequirementLike[], familyReqs: RequirementLike[]) => {
  const inherited = new Set(typeReqs.map(keyOf));
  return familyReqs.filter(r => !inherited.has(keyOf(r)));
};

/**
 * Problems with requirements an owner wants to set: an attribute outside the owner's attribute
 * set cannot be required, and a channel must exist.
 */
export const validateRequirements = (
  requirements: RequirementLike[],
  allowedAttributeIds: Set<string>,
  channelCodes: Set<string>
) => {
  const problems: string[] = [];
  for (const r of requirements) {
    if (!channelCodes.has(r.channel)) problems.push(`Channel '${r.channel}' not found`);
    if (!allowedAttributeIds.has(r.attribute_id)) {
      problems.push(`Attribute ${r.attribute_id} is not part of the attributes of the owner`);
    }
  }
  return [...new Set(problems)];
};

export type DocumentRequirementLike = { channel: string; role_code: string };

const documentKeyOf = (r: DocumentRequirementLike) => `${r.channel}\u0000${r.role_code}`;

/** As `effectiveRequirements`, for the documents a family needs: the union of type and family. */
export const effectiveDocumentRequirements = (
  typeReqs: DocumentRequirementLike[],
  familyReqs: DocumentRequirementLike[]
) => {
  const result = new Map<string, DocumentRequirementLike & { inherited: boolean }>();
  for (const r of typeReqs) {
    result.set(documentKeyOf(r), { channel: r.channel, role_code: r.role_code, inherited: true });
  }
  for (const r of familyReqs) {
    if (!result.has(documentKeyOf(r))) {
      result.set(documentKeyOf(r), {
        channel: r.channel,
        role_code: r.role_code,
        inherited: false
      });
    }
  }
  return [...result.values()].sort(
    (a, b) => a.channel.localeCompare(b.channel) || a.role_code.localeCompare(b.role_code)
  );
};

/** The documents a family may require itself: those the type already requires are dropped. */
export const withoutInheritedDocuments = (
  typeReqs: DocumentRequirementLike[],
  familyReqs: DocumentRequirementLike[]
) => {
  const inherited = new Set(typeReqs.map(documentKeyOf));
  return familyReqs.filter(r => !inherited.has(documentKeyOf(r)));
};

/** Problems with documents an owner wants to require: the channel and a document role must exist. */
export const validateDocumentRequirements = (
  requirements: DocumentRequirementLike[],
  channelCodes: Set<string>,
  documentRoles: Set<string>
) => {
  const problems: string[] = [];
  for (const r of requirements) {
    if (!channelCodes.has(r.channel)) problems.push(`Channel '${r.channel}' not found`);
    if (!documentRoles.has(r.role_code)) {
      problems.push(`Role '${r.role_code}' does not exist or does not take documents on this type`);
    }
  }
  return [...new Set(problems)];
};

import {
  effectivePolicy,
  type EffectivePolicy,
  type PolicyGroup,
  policyOverlap
} from '@hyllahq/api-types/attributeOwnership';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb, AttributeGroupDb, AttributeMembershipDb } from './db/attributesDatabase';

/** The groups of each attribute, in group order, with the policy each of them sets. */
export const policyGroupsByAttribute = (
  groups: readonly AttributeGroupDb[],
  memberships: readonly AttributeMembershipDb[]
) => {
  const byId = new Map(groups.map(group => [group.id, group]));
  const map = new Map<string, PolicyGroup[]>();
  for (const { attribute_id, group_id } of memberships) {
    const group = byId.get(group_id);
    if (!group) continue;
    map.set(attribute_id, [
      ...(map.get(attribute_id) ?? []),
      { id: group.id, code: group.code, sources: group.sources }
    ]);
  }
  return map;
};

/** The policy that applies to each attribute of the workspace, archived ones included. */
export const policiesByAttribute = async (
  db: DatabaseAdapter,
  workspaceId: string
): Promise<Map<string, EffectivePolicy & { type: string }>> => {
  const groupsOf = policyGroupsByAttribute(
    await db.attributes.listGroups(workspaceId),
    await db.attributes.listMemberships(workspaceId)
  );
  return new Map(
    (await db.attributes.listAttributes(workspaceId, true)).map(attribute => [
      attribute.id,
      {
        ...effectivePolicy(attribute.sources, groupsOf.get(attribute.id) ?? []),
        type: attribute.type
      }
    ])
  );
};

/** The policy that applies to one attribute. */
export const policyOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: Pick<AttributeDb, 'id' | 'sources'>
): Promise<EffectivePolicy> => {
  if (attribute.sources !== null) return effectivePolicy(attribute.sources, []);
  const groupsOf = policyGroupsByAttribute(
    await db.attributes.listGroups(workspaceId),
    await db.attributes.listMemberships(workspaceId)
  );
  return effectivePolicy(null, groupsOf.get(attribute.id) ?? []);
};

/** Why an attribute cannot inherit: more than one of its groups sets a policy. */
export const overlapMessage = (code: string, own: string[] | null, groups: PolicyGroup[]) => {
  const overlap = policyOverlap(own, groups);
  if (overlap.length === 0) return null;
  return (
    `Attribute '${code}' inherits its source precedence, but the groups ` +
    `${overlap.map(group => `'${group.code}'`).join(', ')} each set one; ` +
    'give the attribute its own precedence or keep it in only one of them'
  );
};

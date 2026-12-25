import type { AssetKind } from '@hyllahq/api-types/assetsContract';
import type {
  AssetRequirementStrictness,
  EffectiveAssetRequirement
} from '@hyllahq/api-types/requirementsContract';
import type { AssetRequirementKey } from '../requirements/db/requirementsDatabase';
export type MembershipLike = { attribute_id: string; group_id: string };
export type RequirementLike = { channel: string; attribute_id: string };

/**
 * The attributes of a family: its base groups plus its own groups, de-duplicated, since an
 * attribute can be in several groups. Hidden ones are left out, whichever group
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

const assetKeyOf = (r: AssetRequirementKey) => `${r.channel}\u0000${r.role_code}\u0000${r.kind}`;

/** What satisfies both of two requirements for the same assets. */
const stricterOf = (
  a: AssetRequirementStrictness,
  b: AssetRequirementStrictness
): AssetRequirementStrictness => ({
  min_count: Math.max(a.min_count, b.min_count),
  blocking: a.blocking || b.blocking
});

/**
 * As `effectiveRequirements`, for the assets a family needs: the union of type and family, and the
 * stricter of the two where both require the same. `inherited` is what the type asks for.
 */
export const effectiveAssetRequirements = (
  typeReqs: readonly AssetRequirementKey[],
  familyReqs: readonly AssetRequirementKey[]
): EffectiveAssetRequirement[] => {
  const result = new Map<string, EffectiveAssetRequirement>();
  for (const { channel, role_code, kind, min_count, blocking } of typeReqs) {
    const inherited = { min_count, blocking };
    result.set(assetKeyOf({ channel, role_code, kind, ...inherited }), {
      channel,
      role_code,
      kind,
      ...inherited,
      inherited
    });
  }
  for (const own of familyReqs) {
    const { channel, role_code, kind, min_count, blocking } = own;
    const inherited = result.get(assetKeyOf(own))?.inherited ?? null;
    result.set(assetKeyOf(own), {
      channel,
      role_code,
      kind,
      ...stricterOf({ min_count, blocking }, inherited ?? { min_count, blocking }),
      inherited
    });
  }
  return [...result.values()].sort(
    (a, b) =>
      a.channel.localeCompare(b.channel) ||
      a.role_code.localeCompare(b.role_code) ||
      a.kind.localeCompare(b.kind)
  );
};

/** What a family requires itself: only what goes beyond its type, made at least as strict. */
export const withoutInheritedAssets = (
  typeReqs: readonly AssetRequirementKey[],
  familyReqs: readonly AssetRequirementKey[]
): AssetRequirementKey[] => {
  const inherited = new Map(typeReqs.map(r => [assetKeyOf(r), r]));
  return familyReqs.flatMap(own => {
    const base = inherited.get(assetKeyOf(own));
    if (base === undefined) return [own];
    const merged = { ...own, ...stricterOf(own, base) };
    return merged.min_count === base.min_count && merged.blocking === base.blocking ? [] : [merged];
  });
};

/** Problems with assets an owner wants to require; `roles` are those its type accepts. */
export const validateAssetRequirements = (
  requirements: readonly AssetRequirementKey[],
  channelCodes: ReadonlySet<string>,
  roles: readonly { code: string; kinds: AssetKind[]; single: boolean }[]
) => {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const r of requirements) {
    if (!channelCodes.has(r.channel)) problems.push(`Channel '${r.channel}' not found`);
    const role = roles.find(one => one.code === r.role_code);
    if (!role?.kinds.includes(r.kind)) {
      problems.push(
        `Role '${r.role_code}' does not exist or does not take assets of kind '${r.kind}' on this type`
      );
    } else if (role.single && r.min_count > 1) {
      problems.push(`Role '${r.role_code}' holds one asset, so no more can be required`);
    }
    if (seen.has(assetKeyOf(r))) {
      problems.push(
        `Assets of kind '${r.kind}' in role '${r.role_code}' are required more than once for channel '${r.channel}'`
      );
    }
    seen.add(assetKeyOf(r));
  }
  return [...new Set(problems)];
};

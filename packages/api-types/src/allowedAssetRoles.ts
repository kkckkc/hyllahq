import { z } from 'zod';
import { type AssetKind, assetKindSchema } from './assetsContract';

/** The asset roles the records of an entity type accept, and the kinds of asset in each. */
export const typeAssetRolesSchema = z
  .array(
    z.object({
      role: z.string().describe('The code of the asset role'),
      kinds: z
        .array(assetKindSchema)
        .min(1)
        .nullable()
        .describe('The kinds of asset accepted in the role; null for every kind the role takes')
    })
  )
  .nullable();

export type TypeAssetRoles = z.infer<typeof typeAssetRolesSchema>;

/**
 * The roles that a type allows, each with only the kinds it allows there. Null allows every role.
 * What is left out does not fit records of the type.
 */
export const narrowRoles = <R extends { code: string; kinds: AssetKind[] }>(
  roles: readonly R[],
  allowed: TypeAssetRoles
): R[] => {
  if (allowed === null) return [...roles];
  const byRole = new Map(allowed.map(entry => [entry.role, entry.kinds]));
  return roles.flatMap(role => {
    const kinds = byRole.get(role.code);
    if (kinds === undefined) return [];
    if (kinds === null) return [role];
    const narrowed = role.kinds.filter(kind => kinds.includes(kind));
    return narrowed.length === 0 ? [] : [{ ...role, kinds: narrowed }];
  });
};

/** Whether a link of an asset of this kind in the role fits; `roles` are the narrowed ones. */
export const allowsLink = (
  roles: readonly { code: string; kinds: AssetKind[] }[],
  role: string,
  kind: AssetKind
) => roles.some(one => one.code === role && one.kinds.includes(kind));

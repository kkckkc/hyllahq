import type { TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import { narrowRoles } from '@hyllahq/api-types/allowedAssetRoles';
import type { AssetRole } from '@hyllahq/api-types/assetLinksContract';
import type { AssetKind } from '@hyllahq/api-types/assetsContract';

type Role = Pick<AssetRole, 'code' | 'kinds'>;

/** Every role of the workspace by name, as a start for choosing which ones to keep. */
export const everyRole = (roles: readonly Role[]): NonNullable<TypeAssetRoles> =>
  roles.map(role => ({ role: role.code, kinds: null }));

/** Whether the type accepts the kind of asset in the role. */
export const acceptsKind = (value: TypeAssetRoles, role: Role, kind: AssetKind) =>
  narrowRoles([role], value).some(one => one.kinds.includes(kind));

/**
 * Accepts a kind of asset in a role, or stops accepting it. A role left without kinds is not
 * accepted, and one with all its kinds is accepted whatever kinds it takes later.
 */
export const toggleRoleKind = (
  value: NonNullable<TypeAssetRoles>,
  role: Role,
  kind: AssetKind
): NonNullable<TypeAssetRoles> => {
  const kinds = role.kinds.filter(one => acceptsKind(value, role, one) !== (one === kind));
  const entry = { role: role.code, kinds: kinds.length === role.kinds.length ? null : kinds };
  if (kinds.length === 0) return value.filter(one => one.role !== role.code);
  return value.some(one => one.role === role.code)
    ? value.map(one => (one.role === role.code ? entry : one))
    : [...value, entry];
};

/** Whether a draft accepts something else than what is saved; no draft is no change. */
export const assetRolesChanged = (
  draft: TypeAssetRoles | undefined,
  saved: TypeAssetRoles,
  roles: readonly Role[]
) => {
  if (draft === undefined) return false;
  if (draft === null || saved === null) return draft !== saved;
  return roles.some(role =>
    role.kinds.some(kind => acceptsKind(draft, role, kind) !== acceptsKind(saved, role, kind))
  );
};

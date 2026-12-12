import type { Capability, Grant } from '@hyllahq/api-types/permissions';

/** A grant as the API lists it, as the shared permission check sees it. */
export const grantOf = (grant: {
  capabilities: readonly Capability[];
  catalogs: readonly string[];
  locales: readonly string[];
  attribute_groups: readonly string[];
}): Grant => ({
  capabilities: grant.capabilities,
  ...(grant.catalogs.length > 0 || grant.locales.length > 0 || grant.attribute_groups.length > 0
    ? {
        scope: {
          ...(grant.catalogs.length > 0 ? { catalogs: grant.catalogs } : {}),
          ...(grant.locales.length > 0 ? { locales: grant.locales } : {}),
          ...(grant.attribute_groups.length > 0 ? { attributeGroups: grant.attribute_groups } : {})
        }
      }
    : {})
});

import type { DatabaseAdapter } from '../../db/database';

/** The limits a token or webhook may be given, by code (attribute groups by id). */
export type GrantLimits = {
  catalogs: readonly string[];
  locales: readonly string[];
  attribute_groups: readonly string[];
};

/** Why a limit names something the workspace does not have, or null when all exist. */
export const unknownLimit = async (
  db: DatabaseAdapter,
  workspace: string,
  limits: GrantLimits
): Promise<string | null> => {
  for (const code of limits.catalogs) {
    if (!(await db.catalogs.getCatalog(workspace, code))) return `Catalog '${code}' not found`;
  }
  if (limits.locales.length > 0) {
    const known = new Set((await db.locales.listLocales(workspace)).map(locale => locale.code));
    const missing = limits.locales.find(code => !known.has(code));
    if (missing !== undefined) return `Locale '${missing}' not found`;
  }
  if (limits.attribute_groups.length > 0) {
    const known = new Set((await db.attributes.listGroups(workspace)).map(group => group.id));
    const missing = limits.attribute_groups.find(id => !known.has(id));
    if (missing !== undefined) return `Attribute group '${missing}' not found`;
  }
  return null;
};

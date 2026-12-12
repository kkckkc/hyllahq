/** What a role or token is limited to; an empty list is no limit. */
export type Limit = {
  catalogs: string[];
  locales: string[];
  attribute_groups: string[];
};
export const noLimit: Limit = { catalogs: [], locales: [], attribute_groups: [] };
export const isLimited = (limit: Limit) =>
  limit.catalogs.length > 0 || limit.locales.length > 0 || limit.attribute_groups.length > 0;

/** The options to offer in each dimension: all of them, or only these codes. */
export type LimitReach = {
  catalogs: 'all' | readonly string[];
  locales: 'all' | readonly string[];
  attribute_groups: 'all' | readonly string[];
};

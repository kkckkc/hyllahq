type Limit = {
  catalogs?: readonly string[];
  locales?: readonly string[];
  attribute_groups?: readonly string[];
};

/**
 * What a grant is limited to, as text: `sweden; sv-SE; copy`. Empty when it covers everything.
 * Attribute groups are ids; `groupName` turns them into something to read.
 */
export const limitText = (limit: Limit, groupName: (id: string) => string = id => id) =>
  [
    ...(limit.catalogs ?? []),
    ...(limit.locales ?? []),
    ...(limit.attribute_groups ?? []).map(groupName)
  ].join('; ');

/** A role with what it is limited to: `Editor (sweden; sv-SE; copy)`. */
export const roleWithLimit = (
  label: string,
  limit: Limit,
  groupName: (id: string) => string = id => id
) => {
  const text = limitText(limit, groupName);
  return text === '' ? label : `${label} (${text})`;
};

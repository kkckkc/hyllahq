/** What a grant is limited to, as text: `sweden; sv-SE`. Empty when it covers everything. */
export const limitText = (limit: { catalogs?: readonly string[]; locales?: readonly string[] }) =>
  [...(limit.catalogs ?? []), ...(limit.locales ?? [])].join('; ');

/** A role with what it is limited to: `Editor (sweden; sv-SE)`. */
export const roleWithLimit = (
  label: string,
  limit: { catalogs?: readonly string[]; locales?: readonly string[] }
) => {
  const text = limitText(limit);
  return text === '' ? label : `${label} (${text})`;
};

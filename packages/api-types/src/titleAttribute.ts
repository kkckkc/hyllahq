/** Whether the values of an attribute can be the titles of records. They may have locales and channels. */
export const canBeTitleAttribute = (attribute: { type: string; archived: boolean }) =>
  attribute.type === 'text' && !attribute.archived;

/**
 * Orders text attributes by which of them names a record: the one chosen for its entity type, then
 * key attributes. Others stay in their order, so sort a list that is in attribute order.
 */
export const compareForTitle =
  (chosenId: string | null | undefined) =>
  (a: { id: string; key_attribute: boolean }, b: { id: string; key_attribute: boolean }) =>
    Number(b.id === chosenId) - Number(a.id === chosenId) ||
    Number(b.key_attribute) - Number(a.key_attribute);

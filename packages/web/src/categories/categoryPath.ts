/** A category's place as one line. */
export const pathText = (path: readonly string[]) => path.join(' › ');

/** A category's place, with the channel's own id in an imported taxonomy. */
export const categoryText = (category: { path: readonly string[]; external_id: string | null }) =>
  category.external_id === null
    ? pathText(category.path)
    : `${pathText(category.path)} (${category.external_id})`;

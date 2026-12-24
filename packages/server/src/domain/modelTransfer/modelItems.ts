/** The place after the last of the items. */
export const nextOrder = (items: readonly { sort_order: number }[]) =>
  items.reduce((last, item) => Math.max(last, item.sort_order), -1) + 1;

/** The codes of both lists, each once. */
export const union = (mine: readonly string[], added: readonly string[]) => [
  ...new Set([...mine, ...added])
];

type Ordered = { id: string; sort_order: number };

/**
 * All attributes of a workspace, given in their order, after some of them are put in the order of
 * `ids`. Those trade places among themselves, so every other attribute stays where it is. The
 * numbers are kept when they tell the attributes apart, otherwise all are numbered from 0.
 */
export const reorderAmong = <T extends Ordered>(all: readonly T[], ids: readonly string[]): T[] => {
  const byId = new Map(all.map(item => [item.id, item]));
  const moving = ids.flatMap(id => byId.get(id) ?? []);
  const movingIds = new Set(moving.map(item => item.id));
  const distinct = new Set(all.map(item => item.sort_order)).size === all.length;
  let next = 0;
  return all.map((item, index) => {
    const placed = movingIds.has(item.id) ? (moving[next++] ?? item) : item;
    return { ...placed, sort_order: distinct ? item.sort_order : index };
  });
};

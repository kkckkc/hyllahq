/** Adds the id when it is missing and removes it when present, keeping the order of the rest. */
export const toggleId = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter(existing => existing !== id) : [...ids, id];

/** The groups a family ends up with: the base groups first, then its own, each once. */
export const effectiveGroupIds = (baseGroupIds: string[], familyGroupIds: string[]) => [
  ...new Set([...baseGroupIds, ...familyGroupIds])
];

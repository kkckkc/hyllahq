/** Adds the id when it is missing and removes it when present, keeping the order of the rest. */
export const toggleId = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter(existing => existing !== id) : [...ids, id];

/** The groups a family ends up with: the base groups first, then its own, each once. */
export const effectiveGroupIds = (baseGroupIds: string[], familyGroupIds: string[]) => [
  ...new Set([...baseGroupIds, ...familyGroupIds])
];

export type RequirementKey = { channel: string; attribute_id: string };

const sameRequirement = (a: RequirementKey, b: RequirementKey) =>
  a.channel === b.channel && a.attribute_id === b.attribute_id;

export const hasRequirement = (list: RequirementKey[], requirement: RequirementKey) =>
  list.some(existing => sameRequirement(existing, requirement));

/** Adds the requirement when it is missing and removes it when present. */
export const toggleRequirement = (list: RequirementKey[], requirement: RequirementKey) =>
  hasRequirement(list, requirement)
    ? list.filter(existing => !sameRequirement(existing, requirement))
    : [...list, requirement];

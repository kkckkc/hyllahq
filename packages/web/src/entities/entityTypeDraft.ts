/** Adds the id when it is missing and removes it when present, keeping the order of the rest. */
export const toggleId = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter(existing => existing !== id) : [...ids, id];

/** The groups a family ends up with: the base groups first, then its own, each once. */
export const effectiveGroupIds = (baseGroupIds: string[], familyGroupIds: string[]) => [
  ...new Set([...baseGroupIds, ...familyGroupIds])
];

/** The ids with one of them moved to a place in the list. */
export const moveId = (ids: string[], id: string, toIndex: number) => {
  if (!ids.includes(id)) return ids;
  const rest = ids.filter(other => other !== id);
  return [...rest.slice(0, toIndex), id, ...rest.slice(toIndex)];
};

export const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/** The items with these ids, in the order of the ids. */
export const inOrder = <T extends { id: string }>(items: readonly T[], ids: readonly string[]) =>
  ids.flatMap(id => items.find(item => item.id === id) ?? []);

export type RequirementKey = { channel: string; attribute_id: string };

const sameRequirement = (a: RequirementKey, b: RequirementKey) =>
  a.channel === b.channel && a.attribute_id === b.attribute_id;

export const hasRequirement = (list: RequirementKey[], requirement: RequirementKey) =>
  list.some(existing => sameRequirement(existing, requirement));

export type DocumentKey = { channel: string; role_code: string };

const sameDocument = (a: DocumentKey, b: DocumentKey) =>
  a.channel === b.channel && a.role_code === b.role_code;

export const hasDocument = (list: DocumentKey[], document: DocumentKey) =>
  list.some(existing => sameDocument(existing, document));

/** Adds the required document when it is missing and removes it when present. */
export const toggleDocument = (list: DocumentKey[], document: DocumentKey) =>
  hasDocument(list, document)
    ? list.filter(existing => !sameDocument(existing, document))
    : [...list, document];

/** Whether a draft of required documents differs from what is saved; no draft is no change. */
export const documentsChanged = (draft: DocumentKey[] | null, saved: DocumentKey[]) =>
  draft !== null &&
  (draft.length !== saved.length || draft.some(document => !hasDocument(saved, document)));

/** Adds the requirement when it is missing and removes it when present. */
export const toggleRequirement = (list: RequirementKey[], requirement: RequirementKey) =>
  hasRequirement(list, requirement)
    ? list.filter(existing => !sameRequirement(existing, requirement))
    : [...list, requirement];

/**
 * Attributes under their groups, in the order of the groups. An attribute in several groups is
 * listed once, under the first of them that is given; one in none comes last without a group.
 * Empty groups are left out.
 */
export const groupAttributes = <
  A extends { id: string; group_ids: string[]; sort_order: number },
  G extends { id: string }
>(
  attributes: readonly A[],
  groups: readonly G[]
): { group: G | null; attributes: A[] }[] => {
  const ordered = [...attributes].sort((a, b) => a.sort_order - b.sort_order);
  const placed = new Set<string>();
  const result: { group: G | null; attributes: A[] }[] = [];
  for (const group of groups) {
    const members = ordered.filter(
      attribute => !placed.has(attribute.id) && attribute.group_ids.includes(group.id)
    );
    for (const attribute of members) placed.add(attribute.id);
    if (members.length > 0) result.push({ group, attributes: members });
  }
  const rest = ordered.filter(attribute => !placed.has(attribute.id));
  if (rest.length > 0) result.push({ group: null, attributes: rest });
  return result;
};

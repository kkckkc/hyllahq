import type { QualityCriterion, QualityCriterionInput } from '@hyllahq/api-types/qualityContract';

const NEW_PREFIX = 'new:';

/** A criterion added in a draft, which has no id until the entity type is saved. */
export const isNewCriterion = (criterion: Pick<QualityCriterion, 'id'>) =>
  criterion.id.startsWith(NEW_PREFIX);

export const newCriterion = (
  entityTypeId: string,
  input: QualityCriterionInput
): QualityCriterion => ({
  ...input,
  id: `${NEW_PREFIX}${crypto.randomUUID()}`,
  entity_type_id: entityTypeId
});

const inputOf = (criterion: QualityCriterion): QualityCriterionInput => {
  const { id: _id, entity_type_id: _type, ...input } = criterion;
  return input;
};

/** Keys in a fixed order, so equal criteria give the same text whatever order they were built in. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item
  );

export type CriteriaChanges = {
  create: QualityCriterionInput[];
  update: { id: string; criterion: QualityCriterionInput }[];
  remove: string[];
};

/** What it takes to turn the saved criteria into the draft ones. */
export const criteriaChanges = (
  saved: readonly QualityCriterion[],
  draft: readonly QualityCriterion[] | null
): CriteriaChanges => {
  if (draft === null) return { create: [], update: [], remove: [] };
  const savedById = new Map(saved.map(criterion => [criterion.id, criterion]));
  const draftIds = new Set(draft.map(criterion => criterion.id));
  return {
    create: draft.filter(isNewCriterion).map(inputOf),
    update: draft.flatMap(criterion => {
      const existing = savedById.get(criterion.id);
      return existing !== undefined &&
        canonical(inputOf(existing)) !== canonical(inputOf(criterion))
        ? [{ id: criterion.id, criterion: inputOf(criterion) }]
        : [];
    }),
    remove: saved.filter(criterion => !draftIds.has(criterion.id)).map(criterion => criterion.id)
  };
};

export const criteriaChanged = (
  saved: readonly QualityCriterion[],
  draft: readonly QualityCriterion[] | null
) => {
  const { create, update, remove } = criteriaChanges(saved, draft);
  return create.length + update.length + remove.length > 0;
};

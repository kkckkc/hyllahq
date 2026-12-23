import type {
  TaxonomyAffected,
  TaxonomyDecision,
  TaxonomyUpdate
} from '@hyllahq/api-types/taxonomiesContract';

/** What the user chose for one item: a new category, or null to stay. */
export type Choice = { target: string | null };

export const keyOf = (item: TaxonomyAffected) => `${item.category.id}:${item.source?.id ?? ''}`;

/** What is selected for an item: what the user chose, else what the change list leads to. */
export const choiceFor = (
  item: TaxonomyAffected,
  choices: Record<string, Choice>
): Choice | undefined =>
  choices[keyOf(item)] ?? (item.preselected ? { target: item.preselected.target_id } : undefined);

/** The most decisions the API takes at once. */
const BATCH = 1000;

export const batchesOf = (decisions: TaxonomyDecision[]) =>
  Array.from({ length: Math.ceil(decisions.length / BATCH) }, (_, index) =>
    decisions.slice(index * BATCH, (index + 1) * BATCH)
  );

/** The selected decisions among the items still open. */
export const decisionsOf = (
  update: TaxonomyUpdate,
  choices: Record<string, Choice>
): TaxonomyDecision[] => {
  const decisions = new Map<string, TaxonomyDecision>();
  for (const { affected } of update.items) {
    for (const item of affected) {
      const choice = choiceFor(item, choices);
      if (!choice) continue;
      decisions.set(keyOf(item), {
        category_id: item.category.id,
        source_id: item.source?.id ?? null,
        target_id: choice.target
      });
    }
  }
  return [...decisions.values()];
};

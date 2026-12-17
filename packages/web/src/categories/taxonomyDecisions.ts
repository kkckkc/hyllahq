import type {
  TaxonomyAffected,
  TaxonomyDecision,
  TaxonomyUpdate
} from '@hyllahq/api-types/taxonomiesContract';

/** What the user chose for one item: a new category, or null to stay. */
export type Choice = { target: string | null };

export const keyOf = (item: TaxonomyAffected) => `${item.category.id}:${item.source?.id ?? ''}`;

/** The chosen decisions among the items still open. */
export const decisionsOf = (
  update: TaxonomyUpdate,
  choices: Record<string, Choice>
): TaxonomyDecision[] => {
  const decisions = new Map<string, TaxonomyDecision>();
  for (const { affected } of update.items) {
    for (const item of affected) {
      const choice = choices[keyOf(item)];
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

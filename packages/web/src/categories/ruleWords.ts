import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { isSearchable } from '@hyllahq/api-types/entitiesContract';
import { t } from '../i18n/i18n';

export type RuleNames = {
  entityType: (id: string) => string;
  family: (id: string) => string;
  catalog: (code: string) => string;
  attribute: (id: string) => string;
  /** How a value of an attribute reads, which an option shows by its label */
  value: (attributeId: string, value: string) => string;
};

const STATUS_LABELS: Record<string, () => string> = {
  draft: () => t('categories.ruleStatusDraft'),
  active: () => t('categories.ruleStatusActive'),
  archived: () => t('categories.ruleStatusArchived')
};

/** Criteria the editor does not offer, which a rule can still hold when made through the API. */
const EDITED = new Set([
  'entity_type_id',
  'status',
  'family_ids',
  'catalog',
  'q',
  'attribute_filters'
]);

/** The criteria of a rule as the phrases a person reads, the record type first. Call when shown. */
export const ruleWords = (rule: CategoryRule, names: RuleNames) => {
  const phrases = [t('categories.ruleType', { type: names.entityType(rule.entity_type_id) })];
  if (rule.status) {
    phrases.push(
      t('categories.ruleStatus', { status: STATUS_LABELS[rule.status]?.() ?? rule.status })
    );
  }
  if (rule.family_ids?.length) {
    phrases.push(
      t('categories.ruleFamilies', { families: rule.family_ids.map(names.family).join(', ') })
    );
  }
  if (rule.catalog)
    phrases.push(t('categories.ruleCatalog', { catalog: names.catalog(rule.catalog) }));
  if (rule.q) phrases.push(t('categories.ruleText', { text: rule.q }));
  for (const filter of rule.attribute_filters ?? []) {
    const attribute = names.attribute(filter.attribute_id);
    if (filter.values?.length) {
      phrases.push(
        t('categories.ruleAttributeValues', {
          attribute,
          values: filter.values.map(value => names.value(filter.attribute_id, value)).join(', ')
        })
      );
    }
    if (filter.min !== undefined || filter.max !== undefined) {
      phrases.push(
        t('categories.ruleAttributeRange', {
          attribute,
          min: filter.min ?? '…',
          max: filter.max ?? '…'
        })
      );
    }
  }
  const others = Object.entries(rule).filter(
    ([key, value]) => !EDITED.has(key) && value !== undefined
  ).length;
  if (others > 0) phrases.push(t('categories.ruleOthers', { count: others }));
  return phrases;
};

const isGiven = (filter: NonNullable<CategoryRule['attribute_filters']>[number]) =>
  (filter.values?.length ?? 0) > 0 || Boolean(filter.min) || Boolean(filter.max);

/** Drops what is left empty, so that a rule holds only what narrows it. */
export const cleanRule = (rule: CategoryRule): CategoryRule => ({
  ...rule,
  status: rule.status || undefined,
  family_ids: rule.family_ids?.length ? rule.family_ids : undefined,
  catalog: rule.catalog || undefined,
  // A criterion that is still without values is not part of the rule yet
  attribute_filters: rule.attribute_filters?.some(isGiven)
    ? rule.attribute_filters.filter(isGiven)
    : undefined,
  q: rule.q && isSearchable(rule.q.trim()) ? rule.q.trim() : undefined
});

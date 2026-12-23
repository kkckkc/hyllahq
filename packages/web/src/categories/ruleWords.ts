import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { type EntitySearchFilterInput, isSearchable } from '@hyllahq/api-types/entitiesContract';
import { t } from '../i18n/i18n';

export type RuleNames = {
  entityType: (id: string) => string;
  family: (id: string) => string;
  catalog: (code: string) => string;
  category: (id: string) => string;
  channel: (code: string) => string;
  locale: (code: string) => string;
  attribute: (id: string) => string;
  /** How a value of an attribute reads, which an option shows by its label */
  value: (attributeId: string, value: string) => string;
};

const STATUS_LABELS: Record<string, () => string> = {
  draft: () => t('categories.ruleStatusDraft'),
  active: () => t('categories.ruleStatusActive'),
  archived: () => t('categories.ruleStatusArchived')
};

/** What is put in words, or narrows nothing by itself; any other criterion is only counted. */
const WORDED = new Set([
  'entity_type_id',
  'status',
  'family_ids',
  'catalog',
  'q',
  'attribute_filters',
  'category_ids',
  'channel',
  'locale',
  'completeness_channel',
  'completeness_locale',
  'completeness_min',
  'completeness_max',
  'signal_sort'
]);

type Criteria = EntitySearchFilterInput & { entity_type_id: string };

const completenessWords = (rule: Criteria, names: RuleNames) => {
  const { completeness_min: min, completeness_max: max } = rule;
  const phrases = [
    ...(min === undefined ? [] : [t('categories.ruleCompleteAtLeast', { min })]),
    ...(max === undefined
      ? []
      : [max === 99 ? t('categories.ruleIncomplete') : t('categories.ruleCompleteAtMost', { max })])
  ];
  if (rule.completeness_channel === undefined) return phrases;
  const where = [
    names.channel(rule.completeness_channel),
    ...(rule.completeness_locale ? [names.locale(rule.completeness_locale)] : [])
  ].join(' · ');
  return phrases.map(criterion => t('categories.ruleCompleteFor', { criterion, where }));
};

/** The criteria of a rule as the phrases a person reads, the record type first. Call when shown. */
export const ruleWords = (rule: Criteria, names: RuleNames) => {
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
  if (rule.category_ids?.length) {
    phrases.push(
      t('categories.ruleCategories', {
        categories: rule.category_ids.map(names.category).join(', ')
      })
    );
  }
  if (rule.channel)
    phrases.push(t('categories.ruleChannel', { channel: names.channel(rule.channel) }));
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
  if (rule.locale && rule.attribute_filters?.length)
    phrases.push(t('categories.ruleLocale', { locale: names.locale(rule.locale) }));
  phrases.push(...completenessWords(rule, names));
  const others = Object.entries(rule).filter(
    ([key, value]) => !WORDED.has(key) && value !== undefined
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

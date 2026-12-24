import type {
  EntitySearchFilterInput,
  entitySearchFilterShape
} from '@hyllahq/api-types/entitiesContract';
import { signalChipLabel } from '../catalog/signalFormat';
import { t } from '../i18n/i18n';

/** What a search of the records of one type is narrowed to. */
export type Criteria = EntitySearchFilterInput & { entity_type_id: string };

/** How the ids and codes in criteria read. */
export type CriteriaNames = {
  entityType: (id: string) => string;
  family: (id: string) => string;
  catalog: (code: string) => string;
  category: (id: string) => string;
  tree: (code: string) => string;
  channel: (code: string) => string;
  locale: (code: string) => string;
  attribute: (id: string) => string;
  /** How a value of an attribute reads, which an option shows by its label */
  value: (attributeId: string, value: string) => string;
  /** How a bound of a range reads, which is kept in the base unit of a measurement */
  bound: (attributeId: string, bound: string) => string;
};

const STATUS_LABELS: Record<string, () => string> = {
  draft: () => t('categories.ruleStatusDraft'),
  active: () => t('categories.ruleStatusActive'),
  archived: () => t('categories.ruleStatusArchived')
};

/** What is said below; anything the search learns later is counted until it has words. */
const SAID = new Set([
  'entity_type_id',
  'q',
  'status',
  'family_ids',
  'catalog',
  'category_ids',
  'uncategorized_tree',
  'identifier_system',
  'channel',
  'locale',
  'attribute_filters',
  'outdated_locale',
  'completeness_channel',
  'completeness_locale',
  'completeness_max',
  'completeness_min',
  'readiness',
  'readiness_channel',
  'readiness_locale',
  'signal_channel',
  'signal_kind',
  'signal_locale',
  'signal_statuses',
  'signal_min',
  'signal_max',
  'signal_sort'
] satisfies (keyof typeof entitySearchFilterShape | 'entity_type_id')[] as string[]);

/** The criteria as the phrases a person reads, the record type first. Call when shown. */
export const criteriaWords = (criteria: Criteria, names: CriteriaNames) => {
  const phrases = [t('categories.ruleType', { type: names.entityType(criteria.entity_type_id) })];
  if (criteria.status) {
    phrases.push(
      t('categories.ruleStatus', {
        status: STATUS_LABELS[criteria.status]?.() ?? criteria.status
      })
    );
  }
  if (criteria.family_ids?.length) {
    phrases.push(
      t('categories.ruleFamilies', { families: criteria.family_ids.map(names.family).join(', ') })
    );
  }
  if (criteria.catalog) {
    phrases.push(t('categories.ruleCatalog', { catalog: names.catalog(criteria.catalog) }));
  }
  if (criteria.category_ids?.length) {
    phrases.push(
      t('categories.ruleCategories', {
        categories: criteria.category_ids.map(names.category).join(', ')
      })
    );
  }
  if (criteria.uncategorized_tree) {
    phrases.push(
      t('categories.ruleUncategorized', { tree: names.tree(criteria.uncategorized_tree) })
    );
  }
  if (criteria.identifier_system) {
    phrases.push(t('categories.ruleIdentifier', { system: criteria.identifier_system }));
  }
  if (criteria.channel) {
    phrases.push(t('categories.ruleChannel', { channel: names.channel(criteria.channel) }));
  }
  if (criteria.q) phrases.push(t('categories.ruleText', { text: criteria.q }));
  for (const filter of criteria.attribute_filters ?? []) {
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
      const bound = (value: string | undefined) =>
        value === undefined ? '…' : names.bound(filter.attribute_id, value);
      phrases.push(
        t('categories.ruleAttributeRange', {
          attribute,
          min: bound(filter.min),
          max: bound(filter.max)
        })
      );
    }
  }
  // The locale only says where the attribute criteria look
  if (criteria.locale && criteria.attribute_filters?.length) {
    phrases.push(t('categories.ruleLocale', { locale: names.locale(criteria.locale) }));
  }
  if (criteria.outdated_locale) {
    phrases.push(t('categories.ruleOutdated', { locale: names.locale(criteria.outdated_locale) }));
  }
  // Without a limit the channel only scores the records
  const { completeness_min: min, completeness_max: max } = criteria;
  const scope = [
    criteria.completeness_channel && names.channel(criteria.completeness_channel),
    criteria.completeness_locale && names.locale(criteria.completeness_locale)
  ]
    .filter(Boolean)
    .join(' · ');
  if (min !== undefined) {
    phrases.push(
      scope === ''
        ? t('categories.ruleCompletenessMin', { min })
        : t('categories.ruleCompletenessMinFor', { min, scope })
    );
  }
  if (max !== undefined) {
    phrases.push(
      scope === ''
        ? t('categories.ruleCompleteness', { max })
        : t('categories.ruleCompletenessFor', { max, scope })
    );
  }
  // It narrows nothing without the channel and locale it is about
  if (criteria.readiness && criteria.readiness_channel && criteria.readiness_locale !== undefined) {
    const about = [
      names.channel(criteria.readiness_channel),
      criteria.readiness_locale && names.locale(criteria.readiness_locale)
    ]
      .filter(Boolean)
      .join(' · ');
    phrases.push(
      criteria.readiness === 'ready'
        ? t('categories.ruleReady', { scope: about })
        : t('categories.ruleNotReady', { scope: about })
    );
  }
  if (criteria.signal_channel && criteria.signal_kind) {
    const label = signalChipLabel(
      {
        signalKind: criteria.signal_kind,
        signalStatuses: criteria.signal_statuses,
        signalMin: criteria.signal_min,
        signalMax: criteria.signal_max,
        signalSort: criteria.signal_sort
      },
      names.channel(criteria.signal_channel)
    );
    const { signal_locale: locale } = criteria;
    const place =
      locale === '' ? t('categories.ruleSignalWholeChannel') : names.locale(locale ?? '');
    phrases.push(locale === undefined ? label : `${label} (${place})`);
  }
  const others = Object.entries(criteria).filter(
    ([key, value]) => !SAID.has(key) && value !== undefined
  ).length;
  if (others > 0) phrases.push(t('categories.ruleOthers', { count: others }));
  return phrases;
};

import type {
  EntitySearchFilterInput,
  entitySearchFilterShape
} from '@hyllahq/api-types/entitiesContract';
import type { RuleCondition } from '@hyllahq/api-types/rulesContract';
import { signalChipLabel } from '../catalog/signalFormat';
import { t } from '../i18n/i18n';

/** What a search of the records of one type is narrowed to. */
export type Criteria = EntitySearchFilterInput & {
  entity_type_id: string;
  /** The rule of a smart category can be about the variants instead */
  applies_to?: 'records' | 'variants';
  /** Of which at least one must match */
  any_of?: readonly EntitySearchFilterInput[];
  /** Those of a rule, which must all hold */
  conditions?: readonly RuleCondition[];
};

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
  /** How a whole value of an attribute reads, in the form it is stored */
  stored: (attributeId: string, value: unknown) => string;
};

const STATUS_LABELS: Record<string, () => string> = {
  draft: () => t('conditions.statusDraft'),
  active: () => t('conditions.statusActive'),
  archived: () => t('conditions.statusArchived')
};

/** What is said below; anything the search learns later is counted until it has words. */
const SAID = new Set([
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
] satisfies (keyof typeof entitySearchFilterShape)[] as string[]);

/** The criteria as the phrases a person reads, the record type first. Call when shown. */
export const criteriaWords = (
  { entity_type_id, applies_to, any_of, conditions = [], ...criteria }: Criteria,
  names: CriteriaNames
) => {
  const type = names.entityType(entity_type_id);
  const anyOf = (any_of ?? []).map(one => phrasesOf(one, names).join(', '));
  return [
    applies_to === 'variants'
      ? t('conditions.typeVariants', { type })
      : t('conditions.type', { type }),
    ...phrasesOf(criteria, names),
    ...conditions.map(condition => conditionWords(condition, names)),
    ...(anyOf.length < 2
      ? anyOf
      : [t('conditions.anyOf', { criteria: anyOf.join(` ${t('conditions.or')} `) })])
  ];
};

const conditionWords = (condition: RuleCondition, names: CriteriaNames) => {
  const attribute = names.attribute(condition.attribute_id);
  switch (condition.operator) {
    case 'is_empty':
      return t('conditions.attributeIsEmpty', { attribute });
    case 'is_not_empty':
      return t('conditions.attributeIsNotEmpty', { attribute });
    case 'equals':
      return t('conditions.attributeEquals', {
        attribute,
        value: names.stored(condition.attribute_id, condition.value)
      });
  }
};

const phrasesOf = (criteria: EntitySearchFilterInput, names: CriteriaNames) => {
  const phrases: string[] = [];
  if (criteria.status) {
    phrases.push(
      t('conditions.status', {
        status: STATUS_LABELS[criteria.status]?.() ?? criteria.status
      })
    );
  }
  if (criteria.family_ids?.length) {
    phrases.push(
      t('conditions.families', { families: criteria.family_ids.map(names.family).join(', ') })
    );
  }
  if (criteria.catalog) {
    phrases.push(t('conditions.catalog', { catalog: names.catalog(criteria.catalog) }));
  }
  if (criteria.category_ids?.length) {
    phrases.push(
      t('conditions.categories', {
        categories: criteria.category_ids.map(names.category).join(', ')
      })
    );
  }
  if (criteria.uncategorized_tree) {
    phrases.push(t('conditions.uncategorized', { tree: names.tree(criteria.uncategorized_tree) }));
  }
  if (criteria.identifier_system) {
    phrases.push(t('conditions.identifier', { system: criteria.identifier_system }));
  }
  if (criteria.channel) {
    phrases.push(t('conditions.channel', { channel: names.channel(criteria.channel) }));
  }
  if (criteria.q) phrases.push(t('conditions.text', { text: criteria.q }));
  for (const filter of criteria.attribute_filters ?? []) {
    const attribute = names.attribute(filter.attribute_id);
    if (filter.values?.length) {
      phrases.push(
        t('conditions.attributeValues', {
          attribute,
          values: filter.values.map(value => names.value(filter.attribute_id, value)).join(', ')
        })
      );
    }
    if (filter.min !== undefined || filter.max !== undefined) {
      const bound = (value: string | undefined) =>
        value === undefined ? '…' : names.bound(filter.attribute_id, value);
      phrases.push(
        t('conditions.attributeRange', {
          attribute,
          min: bound(filter.min),
          max: bound(filter.max)
        })
      );
    }
  }
  // The locale only says where the attribute criteria look
  if (criteria.locale && criteria.attribute_filters?.length) {
    phrases.push(t('conditions.locale', { locale: names.locale(criteria.locale) }));
  }
  if (criteria.outdated_locale) {
    phrases.push(t('conditions.outdated', { locale: names.locale(criteria.outdated_locale) }));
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
        ? t('conditions.completenessMin', { min })
        : t('conditions.completenessMinFor', { min, scope })
    );
  }
  if (max !== undefined) {
    phrases.push(
      scope === ''
        ? t('conditions.completeness', { max })
        : t('conditions.completenessFor', { max, scope })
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
        ? t('conditions.ready', { scope: about })
        : t('conditions.notReady', { scope: about })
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
    const place = locale === '' ? t('conditions.signalWholeChannel') : names.locale(locale ?? '');
    phrases.push(locale === undefined ? label : `${label} (${place})`);
  }
  const others = Object.entries(criteria).filter(
    ([key, value]) => !SAID.has(key) && value !== undefined
  ).length;
  if (others > 0) phrases.push(t('conditions.others', { count: others }));
  return phrases;
};

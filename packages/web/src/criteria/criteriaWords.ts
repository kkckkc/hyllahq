import {
  type AttributeCondition,
  channelOf,
  type Condition,
  type RecordFilter
} from '@hyllahq/api-types/recordFilter';
import { signalChipLabel } from '../catalog/signalFormat';
import { t } from '../i18n/i18n';

/** What a search of the records of one type is narrowed to. */
export type Criteria = {
  entity_type_id: string;
  /** A smart category can be about the variants instead */
  applies_to?: 'records' | 'variants' | undefined;
  record_filter: RecordFilter;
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

/** The criteria as the phrases a person reads, the record type first. Call when shown. */
export const criteriaWords = (
  { entity_type_id, applies_to, record_filter }: Criteria,
  names: CriteriaNames
) => {
  const type = names.entityType(entity_type_id);
  const { match, conditions } = record_filter;
  const phrases = conditions.map(one => conditionWords(one, names, channelOf(record_filter)));
  return [
    applies_to === 'variants'
      ? t('conditions.typeVariants', { type })
      : t('conditions.type', { type }),
    ...(match === 'all' || phrases.length < 2
      ? phrases
      : [t('conditions.anyOf', { criteria: phrases.join(` ${t('conditions.or')} `) })])
  ];
};

/** Where something is scored or read, such as a channel and a locale; '' for nowhere in particular. */
const placeOf = (
  { channel, locale }: { channel?: string | undefined; locale?: string | undefined },
  names: CriteriaNames
) =>
  [channel && names.channel(channel), locale && names.locale(locale)].filter(Boolean).join(' · ');

const attributeWords = (
  condition: AttributeCondition,
  names: CriteriaNames,
  channel: string | undefined
) => {
  const { attribute_id: id, op, locale } = condition;
  const attribute = names.attribute(id);
  const words = () => {
    switch (op) {
      case 'any_of':
      case 'none_of': {
        const values = condition.values.map(value => names.value(id, value)).join(', ') || '…';
        return op === 'any_of'
          ? t('conditions.attributeValues', { attribute, values })
          : t('conditions.attributeNotValues', { attribute, values });
      }
      case 'equals':
        return t('conditions.attributeEquals', {
          attribute,
          value: names.stored(id, condition.value)
        });
      case 'not_equals':
        return t('conditions.attributeNotEquals', {
          attribute,
          value: names.stored(id, condition.value)
        });
      case 'range': {
        const bound = (value: string | undefined) =>
          value === undefined ? '…' : names.bound(id, value);
        return t('conditions.attributeRange', {
          attribute,
          min: bound(condition.min),
          max: bound(condition.max)
        });
      }
      case 'contains':
        return t('conditions.attributeContains', { attribute, text: condition.text });
      case 'not_contains':
        return t('conditions.attributeNotContains', { attribute, text: condition.text });
      case 'at_least':
        return t('conditions.attributeAtLeast', { attribute, count: condition.count });
      case 'at_most':
        return t('conditions.attributeAtMost', { attribute, count: condition.count });
      case 'is_empty':
        return t('conditions.attributeIsEmpty', { attribute });
      case 'is_not_empty':
        return t('conditions.attributeIsNotEmpty', { attribute });
    }
  };
  // The channel the whole filter is about is said once, by its own condition
  const place = placeOf(
    { channel: condition.channel === channel ? undefined : condition.channel, locale },
    names
  );
  return place === '' ? words() : `${words()} (${place})`;
};

/** One condition as a phrase. Channel is the one that the whole filter is about. */
export const conditionWords = (
  condition: Condition,
  names: CriteriaNames,
  channel?: string
): string => {
  switch (condition.field) {
    case 'status': {
      const status = condition.values.map(one => STATUS_LABELS[one]?.() ?? one).join(', ');
      return condition.op === 'any_of'
        ? t('conditions.status', { status })
        : t('conditions.notStatus', { status });
    }
    case 'family': {
      const families = condition.values.map(names.family).join(', ');
      return condition.op === 'any_of'
        ? t('conditions.families', { families })
        : t('conditions.notFamilies', { families });
    }
    case 'catalog': {
      const catalog = condition.values.map(names.catalog).join(', ');
      return condition.op === 'any_of'
        ? t('conditions.catalog', { catalog })
        : t('conditions.notCatalog', { catalog });
    }
    case 'category': {
      const categories = condition.values.map(names.category).join(', ');
      return condition.op === 'any_of'
        ? t('conditions.categories', { categories })
        : t('conditions.notCategories', { categories });
    }
    case 'uncategorized':
      return t('conditions.uncategorized', { tree: names.tree(condition.tree) });
    case 'identifier':
      return condition.op === 'is_not_empty'
        ? t('conditions.identifier', { system: condition.system })
        : t('conditions.notIdentifier', { system: condition.system });
    case 'channel':
      return t('conditions.channel', { channel: names.channel(condition.channel) });
    case 'text':
      return t('conditions.text', { text: condition.text });
    case 'attribute':
      return attributeWords(condition, names, channel);
    case 'outdated':
      return t('conditions.outdated', { locale: names.locale(condition.locale) });
    case 'completeness': {
      const { min, max } = condition;
      const scope = placeOf(condition, names);
      return [
        min === undefined
          ? []
          : scope === ''
            ? t('conditions.completenessMin', { min })
            : t('conditions.completenessMinFor', { min, scope }),
        max === undefined
          ? []
          : scope === ''
            ? t('conditions.completenessMax', { max })
            : t('conditions.completenessFor', { max, scope })
      ]
        .flat()
        .join(', ');
    }
    case 'readiness': {
      const scope = placeOf(condition, names);
      if (scope === '') {
        return t(
          condition.value === 'ready' ? 'conditions.readyAnywhere' : 'conditions.notReadyAnywhere'
        );
      }
      return condition.value === 'ready'
        ? t('conditions.ready', { scope })
        : t('conditions.notReady', { scope });
    }
    case 'signal': {
      const { locale } = condition;
      const label = signalChipLabel(
        {
          signalKind: condition.kind,
          signalStatuses: condition.statuses,
          signalMin: condition.min,
          signalMax: condition.max
        },
        names.channel(condition.channel)
      );
      const place = locale === '' ? t('conditions.signalWholeChannel') : names.locale(locale ?? '');
      return locale === undefined ? label : `${label} (${place})`;
    }
  }
};

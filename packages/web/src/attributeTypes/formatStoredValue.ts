import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { plainText } from '@hyllahq/api-types/quality';
import { format, t } from '../i18n/i18n';

/** What of an attribute decides how its stored values read. */
export type ValueAttribute = { type: string; config: unknown };

/** Names for the records a value points at; an id that is not resolved is shown as it is. */
export type NameResolvers = {
  entity?: (id: string) => string | undefined;
  asset?: (id: string) => string | undefined;
};

const MAX_LENGTH = 120;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const shorten = (text: string) =>
  text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 3)}...` : text;

const yesNo = (value: boolean) => (value ? t('common.yes') : t('common.no'));

const number = (value: number) => format().number(value, { maximumFractionDigits: 20 });

/** An amount and the unit or currency after it: a price holds its amount as a decimal string. */
const amountOf = (value: Record<string, unknown>): string | undefined => {
  const unit = value['unit'] ?? value['currency'];
  const amount = value['amount'];
  if (unit === undefined || unit === null) return undefined;
  if (typeof amount === 'string' && amount !== '' && !Number.isNaN(Number(amount))) {
    return `${format().decimal(amount)} ${String(unit)}`;
  }
  return typeof amount === 'number' ? `${number(amount)} ${String(unit)}` : undefined;
};

/** A value by its shape alone, for when the attribute is not known. */
const byShape = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  if (typeof value === 'boolean') return yesNo(value);
  if (typeof value === 'number') return number(value);
  if (typeof value === 'string') return DATE_ONLY.test(value) ? format().date(value) : value;
  if (Array.isArray(value)) return shorten(value.map(byShape).join(', '));
  if (isRecord(value)) {
    const amount = amountOf(value);
    if (amount !== undefined) return amount;
  }
  return shorten(JSON.stringify(value));
};

const optionLabelOf = (config: unknown, code: unknown) => {
  const options = isRecord(config) && Array.isArray(config['options']) ? config['options'] : [];
  const found = options.find(option => isRecord(option) && option['code'] === code);
  return isRecord(found) && typeof found['label'] === 'string' ? found['label'] : undefined;
};

const each = (value: unknown, one: (item: unknown) => string) =>
  Array.isArray(value) ? value.map(one).join(', ') : one(value);

const byType = (
  value: unknown,
  attribute: ValueAttribute,
  resolve: NameResolvers
): string | undefined => {
  const { type, config } = attribute;
  switch (type) {
    case 'select':
    case 'multi_select':
      return each(value, item => optionLabelOf(config, item) ?? byShape(item));
    case 'entity_reference':
      return each(value, item =>
        typeof item === 'string' ? (resolve.entity?.(item) ?? item) : ''
      );
    case 'asset_reference':
      return each(value, item => (typeof item === 'string' ? (resolve.asset?.(item) ?? item) : ''));
    case 'rich_text':
      return typeof value === 'string' ? shorten(plainText(value)) : undefined;
    case 'table':
      return Array.isArray(value)
        ? t('attributeTypes.rowCount', { count: value.length })
        : undefined;
    case 'price':
    case 'measurement':
    case 'number':
    case 'date':
    case 'boolean':
    case 'text':
      return byShape(value);
    default: {
      // A plugin's type may describe its own values
      const shown = findAttributeType(type)?.display(value, config as never);
      return shown ?? undefined;
    }
  }
};

/**
 * A stored value as one line of text for its attribute's type: a price with its currency, an
 * option by its label, a date and a boolean the way the user writes them, a reference by the name
 * of its record. Without the attribute, or for a value its type does not describe, the value is
 * read by its shape.
 */
export const formatStoredValue = (
  value: unknown,
  attribute: ValueAttribute | Attribute | undefined,
  resolve: NameResolvers = {}
): string => {
  if (value === undefined || value === null) return '';
  if (attribute === undefined) return byShape(value);
  return byType(value, attribute, resolve) ?? byShape(value);
};

/** The ids of the records that a stored value points at, so that their names can be loaded. */
export const referencedIds = (
  value: unknown,
  attribute: ValueAttribute | Attribute | undefined
): { entity: string[]; asset: string[] } => {
  const ids = (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === 'string'
  );
  return {
    entity: attribute?.type === 'entity_reference' ? ids : [],
    asset: attribute?.type === 'asset_reference' ? ids : []
  };
};

/** A value by its shape alone; what to use where there is no attribute to go by. */
export const formatUntypedValue = byShape;

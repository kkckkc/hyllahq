import { format, t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { VariantDefinition } from '@hyllahq/api-types/variantDefinitionsContract';
import { ownerLevel } from './variantTree';

type Levels = VariantDefinition['levels'];

/**
 * How a record at a level of a variant tree treats an attribute: `edit` when it is set here or may
 * be overridden here, `inherited` when it only flows down from a level above, and `hidden` when a
 * level below owns it. Outside a variant tree everything is edited.
 */
export type LevelRole = 'edit' | 'inherited' | 'hidden';

export const roleAtLevel = (
  attribute: Attribute,
  levels: Levels | undefined,
  level: number
): LevelRole => {
  if (levels === undefined) return 'edit';
  const owner = ownerLevel(levels, attribute.id);
  if (owner === level) return 'edit';
  if (owner > level) return 'hidden';
  const isAxis = levels.some(candidate => candidate.axes.includes(attribute.id));
  return attribute.overridable && !isAxis ? 'edit' : 'inherited';
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string => {
  if (typeof value === 'string') {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? format().date(value) : value;
  }
  if (typeof value === 'number') return format().number(value, { maximumFractionDigits: 20 });
  // A price holds its amount as a decimal string
  if (isRecord(value) && typeof value['amount'] === 'string') {
    return `${format().decimal(value['amount'])} ${String(value['currency'] ?? '')}`;
  }
  if (Array.isArray(value)) return value.map(text).join(', ');
  if (isRecord(value)) {
    const parts = Object.values(value).filter(part => part !== null && part !== undefined);
    return parts.map(text).join(' ');
  }
  return String(value);
};

/** A stored value as one line of text, for showing where it is not edited. */
export const displayValue = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  if (typeof value === 'boolean') return value ? t('common.yes') : t('common.no');
  return text(value);
};

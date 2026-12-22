import {
  formatStoredValue,
  type NameResolvers,
  type ValueAttribute
} from '../attributeTypes/formatStoredValue';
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

/** A stored value as one line of text, for showing where it is not edited. */
export const displayValue = (
  value: unknown,
  attribute?: ValueAttribute,
  resolve?: NameResolvers
): string => formatStoredValue(value, attribute, resolve);

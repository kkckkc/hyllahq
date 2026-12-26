import { attributeConfigSchemas } from '../attributesContract';
import { defineAttributeType, fail } from './definition';
import { numberFromCell, plainCell } from './values';

const decimalPlaces = (value: number) => {
  const [, fraction = ''] = value.toFixed(10).replace(/0+$/, '').split('.');
  return fraction.length;
};

export const numberType = defineAttributeType({
  code: 'number',
  label: 'Number',
  hint: 'Plain number',
  configSchema: attributeConfigSchemas.number,
  filterTests: ['equals', 'not_equals', 'range'],
  validate: (raw, { decimals, min, max }, { rule }) => {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return fail('Expected a number');
    if (decimalPlaces(raw) > decimals) {
      fail(decimals === 0 ? 'Expected a whole number' : `At most ${decimals} decimal places`);
    }
    if (min !== undefined && raw < min) rule(`Must be at least ${min}`);
    if (max !== undefined && raw > max) rule(`Must be at most ${max}`);
    return raw;
  },
  normalise: value => value,
  number: value => value as number,
  toCell: plainCell,
  fromCell: numberFromCell,
  display: value => (typeof value === 'number' ? String(value) : null)
});

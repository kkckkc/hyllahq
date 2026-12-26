import { attributeConfigSchemas } from '../attributesContract';
import { validateDate } from '../validation';
import { defineAttributeType } from './definition';
import { parseDate, plainCell, textDisplay } from './values';

export const dateType = defineAttributeType({
  code: 'date',
  label: 'Date',
  hint: 'Calendar date',
  configSchema: attributeConfigSchemas.date,
  filterTests: ['equals', 'not_equals', 'range'],
  validate: (raw, config, { rule, today }) => {
    const value = parseDate(raw);
    rule(validateDate(value, config, today ?? new Date().toISOString().slice(0, 10)));
    return value;
  },
  normalise: value => value,
  toCell: plainCell,
  fromCell: cell => cell.trim(),
  display: textDisplay
});

import { attributeConfigSchemas } from '../attributesContract';
import { validateLength, validateTextFormat, validateTextPattern } from '../validation';
import { defineAttributeType } from './definition';
import { parseText, plainCell, textDisplay } from './values';

export const textType = defineAttributeType({
  code: 'text',
  label: 'Text',
  hint: 'One line',
  configSchema: attributeConfigSchemas.text,
  filterTests: ['equals', 'not_equals', 'contains', 'not_contains'],
  validate: (raw, config, { rule }) => {
    const value = parseText(raw);
    const { min_length, max_length, pattern, pattern_message, format } = config;
    rule(validateLength(value.length, min_length, max_length));
    rule(validateTextPattern(value, pattern, pattern_message));
    rule(validateTextFormat(value, format));
    return value;
  },
  normalise: value => value,
  toCell: plainCell,
  fromCell: cell => cell,
  display: textDisplay,
  // A format such as a GTIN or a web address is not written in any language
  prose: (value, config) =>
    config.format === undefined && typeof value === 'string' ? value : null
});

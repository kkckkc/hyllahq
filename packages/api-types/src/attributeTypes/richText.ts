import { attributeConfigSchemas } from '../attributesContract';
import { plainText } from '../quality';
import { validateLength, visibleLength } from '../validation';
import { defineAttributeType } from './definition';
import { parseText, plainCell, textDisplay } from './values';

export const richTextType = defineAttributeType({
  code: 'rich_text',
  label: 'Rich text',
  hint: 'Paragraphs, lists',
  configSchema: attributeConfigSchemas.rich_text,
  filterTests: ['contains', 'not_contains'],
  validate: (raw, config, { rule }) => {
    const value = parseText(raw);
    rule(validateLength(visibleLength(value), config.min_length, config.max_length));
    return value;
  },
  normalise: value => value,
  // Found by what is read, not by the markup
  searchEntries: value =>
    typeof value === 'string' ? [{ key: value, text: plainText(value) }] : [],
  toCell: plainCell,
  fromCell: cell => cell,
  display: textDisplay,
  prose: value => (typeof value === 'string' ? plainText(value) : null)
});

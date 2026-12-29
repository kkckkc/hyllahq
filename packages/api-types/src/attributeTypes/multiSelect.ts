import { attributeConfigSchemas } from '../attributesContract';
import { validateItemCount } from '../validation';
import { defineAttributeType, fail } from './definition';
import {
  checkOptionCodes,
  listFromCell,
  optionLabel,
  optionsChangeProblem,
  plainCell,
  previousList
} from './values';

export const multiSelectType = defineAttributeType({
  code: 'multi_select',
  label: 'Multi-select',
  hint: 'Several options',
  configSchema: attributeConfigSchemas.multi_select,
  filterTests: ['any_of', 'none_of', 'equals', 'not_equals', 'at_least', 'at_most'],
  configChangeProblem: optionsChangeProblem,
  validate: (raw, config, { previous, rule }) => {
    if (!Array.isArray(raw) || raw.some(item => typeof item !== 'string')) {
      return fail('Expected a list of option codes');
    }
    const codes = raw as string[];
    if (new Set(codes).size !== codes.length) fail('Options must not repeat');
    checkOptionCodes(config.options, codes, previousList(previous));
    rule(validateItemCount(codes.length, config.min_items, config.max_items));
    return codes;
  },
  normalise: value => value,
  toCell: plainCell,
  fromCell: listFromCell,
  display: (value, config) =>
    Array.isArray(value) && value.length > 0
      ? value.map(code => optionLabel(config.options, code)).join(', ')
      : null
});

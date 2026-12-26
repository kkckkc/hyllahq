import { attributeConfigSchemas } from '../attributesContract';
import { defineAttributeType, fail } from './definition';
import {
  checkOptionCodes,
  optionLabel,
  optionsChangeProblem,
  plainCell,
  previousList
} from './values';

export const selectType = defineAttributeType({
  code: 'select',
  label: 'Select',
  hint: 'One of a list of options',
  configSchema: attributeConfigSchemas.select,
  filterTests: ['any_of', 'none_of', 'equals', 'not_equals'],
  configChangeProblem: optionsChangeProblem,
  validate: (raw, config, { previous }) => {
    if (typeof raw !== 'string') return fail('Expected an option code');
    checkOptionCodes(config.options, [raw], previousList(previous));
    return raw;
  },
  normalise: value => value,
  toCell: plainCell,
  fromCell: cell => cell.trim(),
  display: (value, config) =>
    typeof value === 'string' ? optionLabel(config.options, value) : null
});

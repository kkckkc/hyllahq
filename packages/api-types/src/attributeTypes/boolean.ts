import { attributeConfigSchemas } from '../attributesContract';
import { CellError, defineAttributeType, fail } from './definition';
import { plainCell } from './values';

const BOOLEANS: Record<string, boolean> = {
  true: true,
  false: false,
  yes: true,
  no: false,
  '1': true,
  '0': false
};

export const booleanType = defineAttributeType({
  code: 'boolean',
  label: 'Boolean',
  hint: 'Yes / No',
  configSchema: attributeConfigSchemas.boolean,
  filterTests: ['any_of', 'none_of', 'equals', 'not_equals'],
  validate: raw => (typeof raw === 'boolean' ? raw : fail('Expected true or false')),
  normalise: value => value,
  toCell: plainCell,
  fromCell: cell => {
    const value = BOOLEANS[cell.trim().toLowerCase()];
    if (value === undefined) throw new CellError(`'${cell}' is not true or false`);
    return value;
  },
  display: value => (typeof value === 'boolean' ? (value ? 'Yes' : 'No') : null)
});

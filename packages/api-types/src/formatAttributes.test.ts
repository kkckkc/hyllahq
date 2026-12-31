import { describe, expect, it } from 'vitest';
import {
  attributeNamesOf,
  FILLED,
  hasSetAttributes,
  requiredNames,
  REQUIREMENTS,
  SET_FORMATS,
  sometimesRequired
} from './formatAttributes';

describe('the attributes of formats', () => {
  it.each(SET_FORMATS)('are all known to %s', format => {
    const names = attributeNamesOf(format)!;
    const used = [
      ...REQUIREMENTS[format].flatMap(need =>
        need.type === 'one_of' ? need.options.flat() : [need.name]
      ),
      ...Object.keys(FILLED[format])
    ];
    expect(used.filter(name => !names.includes(name))).toEqual([]);
  });

  it('are any for files without set names', () => {
    expect(hasSetAttributes('json')).toBe(false);
    expect(attributeNamesOf('csv')).toBeNull();
  });

  it('are checked under the first of the options', () => {
    expect(requiredNames('bmecat_xml')).toEqual([
      'supplier_aid',
      'description_short',
      'order_unit',
      'price_amount',
      'price_currency'
    ]);
  });

  it('leave out of what is always required what only some products need', () => {
    expect(requiredNames('google_xml')).not.toContain('availability_date');
    expect(sometimesRequired('google_xml')).toEqual([
      { type: 'sometimes', name: 'availability_date', when: 'preorder' }
    ]);
  });
});

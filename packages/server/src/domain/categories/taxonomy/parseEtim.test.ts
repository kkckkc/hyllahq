import { describe, expect, it } from 'vitest';
import { etimRelease } from './etimFixture';
import { parseEtimRelease } from './parseEtim';
import { readTaxonomy } from './readTaxonomy';
import { TaxonomyFileError } from './parsedTaxonomy';

describe('parseEtimRelease', () => {
  it('reads groups and classes as categories, parents first', () => {
    const parsed = parseEtimRelease(etimRelease);
    expect(parsed.version).toBe('9.0');
    expect(parsed.categories).toEqual([
      { externalId: 'EG000001', parentId: null, label: 'Cables' },
      { externalId: 'EC000001', parentId: 'EG000001', label: 'Cable' }
    ]);
  });

  it('reads labels in the language asked for, falling back to English', () => {
    const parsed = parseEtimRelease(etimRelease, 'sv');
    expect(parsed.categories.map(category => category.label)).toEqual(['Cables', 'Kabel']);
    expect(parsed.etim?.features.map(feature => feature.label)).toEqual([
      'Längd',
      'Colour',
      'Waterproof'
    ]);
  });

  it('reads the features, values and units of a class', () => {
    const { etim } = parseEtimRelease(etimRelease);
    expect(etim?.units).toEqual([{ code: 'EU000001', label: 'Millimetre', abbreviation: 'mm' }]);
    expect(etim?.values.map(value => value.label)).toEqual(['Red', 'Blue']);
    expect(etim?.classFeatures).toEqual([
      {
        classCode: 'EC000001',
        featureCode: 'EF000001',
        type: 'N',
        unitCode: 'EU000001',
        sortOrder: 0,
        valueCodes: []
      },
      {
        classCode: 'EC000001',
        featureCode: 'EF000002',
        type: 'A',
        unitCode: null,
        sortOrder: 1,
        valueCodes: ['EV000001', 'EV000002']
      },
      {
        classCode: 'EC000001',
        featureCode: 'EF000003',
        type: 'L',
        unitCode: null,
        sortOrder: 2,
        valueCodes: []
      }
    ]);
  });

  it('refuses a file without classes', () => {
    expect(() => parseEtimRelease('<ETIM><Classes/></ETIM>')).toThrow(TaxonomyFileError);
  });
});

describe('readTaxonomy for ETIM', () => {
  it('hashes the language with the file', () => {
    const bytes = new TextEncoder().encode(etimRelease);
    expect(readTaxonomy('etim', bytes, 'sv').hash).not.toBe(readTaxonomy('etim', bytes).hash);
  });
});

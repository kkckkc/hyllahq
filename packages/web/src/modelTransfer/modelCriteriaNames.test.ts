import type {
  ModelCriteria,
  ModelDocument,
  ModelItem
} from '@hyllahq/api-types/modelTransferContract';
import { describe, expect, it } from 'vitest';
import { criteriaWords } from '../criteria/criteriaWords';
import { criteriaByCode, modelCriteriaNames, recordsAskedFor } from './modelCriteriaNames';

const attribute = (code: string, label: string, type: string, config = {}) =>
  ({ code, label, type, config }) as ModelItem<'attributes'>;

const model = (sections: Partial<ModelDocument>): ModelDocument => ({
  format: 'hyllahq.model',
  version: 1,
  ...sections
});

const family = (entity_type: string, code: string, label: string): ModelItem<'families'> => ({
  entity_type,
  code,
  label,
  sort_order: 0,
  groups: [],
  requirements: []
});

const file = model({
  attributes: [
    attribute('colour', 'Colour', 'select', { options: [{ code: 'red', label: 'Bright red' }] }),
    attribute('weight', 'Weight', 'measurement', { family: 'weight', default_unit: 'g' }),
    attribute('brand', 'Brand', 'entity_reference')
  ],
  families: [family('brand', 'shirt', 'Wrong'), family('product', 'shirt', 'Shirts')]
});
const here = model({
  attributes: [attribute('colour', 'Old colour', 'select')],
  catalogs: [{ code: 'eu', label: 'Europe' }]
});

const criteria: ModelCriteria = {
  entity_type: 'product',
  record_filter: {
    match: 'all',
    conditions: [
      { field: 'attribute', attribute: 'colour', op: 'any_of', values: ['red'] },
      { field: 'family', op: 'any_of', values: ['shirt'] },
      { field: 'catalog', op: 'any_of', values: ['eu', 'us'] },
      { field: 'attribute', attribute: 'weight', op: 'range', min: '2' },
      { field: 'attribute', attribute: 'brand', op: 'any_of', values: ['r1', 'r2'] }
    ]
  }
};

describe('modelCriteriaNames', () => {
  it('names things by the first model that has them, and else by their code', () => {
    const names = modelCriteriaNames(criteria, [file, here], {
      entity: id => (id === 'r1' ? 'Nike' : undefined)
    });
    const words = criteriaWords(criteriaByCode(criteria), names);
    expect(words[0]).toContain('product');
    expect(words[1]).toContain('Colour is Bright red');
    expect(words[2]).toContain('Shirts');
    expect(words[3]).toContain('Europe, us');
    expect(words[4]).toContain('2000 g');
    expect(words[5]).toContain('Nike, r2');
    expect(modelCriteriaNames(criteria, [here, file]).attribute('colour')).toBe('Old colour');
  });

  it('finds the records asked for', () => {
    expect(recordsAskedFor(criteria, [file, here])).toEqual(['r1', 'r2']);
  });
});

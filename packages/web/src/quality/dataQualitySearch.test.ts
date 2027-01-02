import { describe, expect, it } from 'vitest';
import { dataQualitySearch } from './dataQualitySearch';

describe('dataQualitySearch', () => {
  it('keeps the measure and the entity type', () => {
    expect(dataQualitySearch({ view: 'score', type: 'product' })).toEqual({
      view: 'score',
      type: 'product'
    });
  });

  it('leaves out what it does not know', () => {
    expect(dataQualitySearch({ view: 'required', type: 1, other: 'x' })).toEqual({});
  });
});

import { describe, expect, it } from 'vitest';
import { applyTemplate } from './deliveryTemplate';
import { linkValue, withLinkValues } from './linkValues';

const chair = { id: '1', name: 'Oak | chair', identifier: 'A1' };
const table = { id: '2', name: 'Back\\slash' };
const gone = { id: '3', hidden: true as const };

describe('linkValue', () => {
  it('has what says most of a link in a cell', () => {
    expect(linkValue(chair, 'csv')).toBe('Oak | chair');
    expect(linkValue({ id: '1', identifier: 'A1' }, 'csv')).toBe('A1');
    expect(linkValue({ id: '1' }, 'csv')).toBe('1');
    expect(linkValue({ id: '1', url: '/i.jpg' }, 'csv')).toBe('/i.jpg');
  });

  it('keeps several in order, and tells a separator from a part of a name', () => {
    expect(linkValue([table, gone, chair], 'json')).toEqual([table, chair]);
    expect(linkValue([table, gone, chair], 'csv')).toBe('Back\\\\slash | Oak \\| chair');
  });

  it('sends nothing of what is hidden', () => {
    for (const form of ['json', 'csv'] as const) {
      expect(linkValue(gone, form)).toBeUndefined();
      expect(linkValue(gone, form, 'id')).toBeUndefined();
      expect(linkValue([gone], form)).toBeUndefined();
    }
  });

  it('takes one part, with a place for a link without it', () => {
    expect(linkValue(chair, 'json', 'identifier')).toBe('A1');
    expect(linkValue([table, chair], 'json', 'identifier')).toEqual([null, 'A1']);
    expect(linkValue([table, chair], 'csv', 'identifier')).toBe(' | A1');
    expect(linkValue([table], 'json', 'identifier')).toBeUndefined();
    expect(linkValue([table], 'csv', 'identifier')).toBeUndefined();
  });
});

describe('withLinkValues', () => {
  const row = {
    entity_id: 'a',
    values: { title: 'Set', parts: ['1', '3'], image: '4', other: '3' },
    links: { parts: [chair, gone], image: { id: '4', url: '/i.jpg' }, other: gone }
  };

  it('puts the links in place of the ids, with whole URLs', () => {
    expect(withLinkValues(row, 'json', 'https://pim.example').values).toEqual({
      title: 'Set',
      parts: [chair],
      image: { id: '4', url: 'https://pim.example/i.jpg' }
    });
    expect(withLinkValues(row, 'json', undefined).values.image).toEqual({ id: '4' });
  });

  it('gives a column the part it asks for', () => {
    const field = (name: string, id: string, part?: 'url' | 'name' | 'id') => ({
      name,
      source: { type: 'field' as const, field: id, ...(part && { part }) }
    });
    const columns = [
      field('src', 'image', 'url'),
      field('names', 'parts', 'name'),
      field('none', 'other', 'id')
    ];
    const linked = withLinkValues(row, 'csv', 'https://pim.example');
    expect(applyTemplate(columns, linked, 'csv')).toEqual({
      src: 'https://pim.example/i.jpg',
      names: 'Oak \\| chair'
    });
    // Rows from before links were kept
    expect(applyTemplate(columns, { values: { image: '4', other: '3' } }, 'json')).toEqual({
      none: '3'
    });
  });
});

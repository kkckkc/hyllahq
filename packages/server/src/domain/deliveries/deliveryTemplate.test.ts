import type { DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import { describe, expect, it } from 'vitest';
import { applyTemplate, jsonNameProblem } from './deliveryTemplate';

const columns = (...names: string[]): DeliveryTemplateColumn[] =>
  names.map(name => ({ name, source: { type: 'field', field: name } }));

describe('jsonNameProblem', () => {
  it('accepts names that fit in one object', () => {
    expect(jsonNameProblem(columns('a', 'b.c', 'b.d'))).toBeNull();
  });

  it.each(['a a.b', 'a.b.c a.b', 'a..b', '.a', 'a.__proto__.b'])('refuses %s', names => {
    expect(jsonNameProblem(columns(...names.split(' ')))).not.toBeNull();
  });
});

describe('applyTemplate', () => {
  it('reads only values the record has, not inherited object members', () => {
    expect(applyTemplate(columns('constructor'), { values: {} }, 'json')).toEqual({});
  });

  it('goes by the name of a column that nobody chose a source for', () => {
    const template: DeliveryTemplateColumn[] = [
      { name: 'title', source: { type: 'automatic' } },
      { name: 'link', source: { type: 'automatic' } }
    ];
    const row = { values: { title: 'Chair', brand: 'Acme' } };
    expect(applyTemplate(template, row, 'google_xml')).toEqual({ title: 'Chair' });
  });

  it('keeps a dotted name whole for CSV', () => {
    expect(applyTemplate(columns('a.b'), { values: { 'a.b': 1 } }, 'csv')).toEqual({ 'a.b': 1 });
  });
});

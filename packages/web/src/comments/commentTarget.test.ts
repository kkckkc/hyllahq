import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { sharedScope } from '../catalog/contentScope';
import {
  fieldTarget,
  isComplete,
  recordTarget,
  targetFromSelection,
  withKind
} from './commentTarget';

const attribute = (id: string, localizable: boolean, scopable: boolean) =>
  ({ id, localizable, scopable }) as Attribute;

const name = attribute('name', true, false);
const weight = attribute('weight', false, true);
const cell = { locale: 'sv', catalog: 'shop', channel: '*' };

describe('comment targets', () => {
  it('starts from the selection', () => {
    expect(targetFromSelection('record', 'a', [name], () => cell)).toEqual(recordTarget('a'));
    expect(targetFromSelection('all', 'a', [name], () => cell)).toEqual(recordTarget('a'));
    expect(targetFromSelection('name', 'a', [name], () => cell)).toMatchObject({
      kind: 'field',
      attributeId: 'name',
      locale: 'sv',
      catalog: '*',
      channel: '*'
    });
  });

  it('keeps only the locale and scope that the attribute has', () => {
    expect(fieldTarget('a', weight, cell)).toMatchObject({
      locale: '*',
      catalog: 'shop',
      channel: '*'
    });
  });

  it('drops the field when the kind changes to a record or variant', () => {
    const field = fieldTarget('a', name, cell);
    expect(withKind(field, 'variant', null)).toEqual({ ...recordTarget('a'), kind: 'variant' });
    expect(withKind(recordTarget('a'), 'field', field)).toEqual(field);
  });

  it('needs a locale for a localizable field', () => {
    expect(isComplete(recordTarget('a'), [])).toBe(true);
    expect(isComplete(fieldTarget('a', name, { locale: '*', ...sharedScope }), [name])).toBe(false);
    expect(isComplete(fieldTarget('a', name, cell), [name])).toBe(true);
  });
});

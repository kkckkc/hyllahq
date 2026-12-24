import { describe, expect, it } from 'vitest';
import {
  type CheckedAttribute,
  consistencyRequest,
  MAX_VALUE_LENGTH,
  recordsToCheck
} from './consistencyInput';
import type { DetectorRecord, Observation } from './detectors';

const attribute = (id: string, type: string): [string, CheckedAttribute] => [
  id,
  { id, code: id, label: id, description: '', type, config: {} }
];
const attributes = new Map([
  attribute('description', 'text'),
  attribute('material', 'text'),
  attribute('weight', 'number'),
  attribute('price', 'price')
]);
const record = (id: string, parent_id: string | null = null): [string, DetectorRecord] => [
  id,
  { id, entity_type_id: 't', family_id: 'f', parent_id }
];
const records = new Map([record('model'), record('variant', 'model')]);
const value = (entity_id: string, attribute_id: string, held: unknown): Observation => ({
  entity_id,
  attribute_id,
  locale: '',
  catalog: '',
  channel: '',
  value: held
});
const check = (id: string, observations: Observation[]) =>
  recordsToCheck([id], records, attributes, observations)[0];

describe('what the AI check is given', () => {
  it('compares the own values of a variant with those it inherits', () => {
    const found = check('variant', [
      value('model', 'description', 'Cotton shirt'),
      value('model', 'material', 'Cotton'),
      value('variant', 'material', 'Polyester')
    ])!;
    expect(found.values.map(({ observation, own }) => [observation.value, own])).toEqual([
      ['Cotton shirt', false],
      ['Polyester', true]
    ]);
  });

  it('leaves out records with nothing to compare', () => {
    expect(check('model', [value('model', 'description', 'Shirt')])).toBeUndefined();
    expect(
      check('model', [value('model', 'description', 'Shirt'), value('model', 'price', [])])
    ).toBeUndefined();
    expect(
      check('variant', [value('model', 'description', 'Shirt'), value('model', 'weight', 1)])
    ).toBeUndefined();
  });

  it('has a hash that follows the values, also inherited ones', () => {
    const own = value('variant', 'material', 'Polyester');
    const hashOf = (text: string) =>
      check('variant', [value('model', 'description', text), own])!.content_hash;
    expect(hashOf('Cotton')).toBe(hashOf('Cotton'));
    expect(hashOf('Cotton')).not.toBe(hashOf('Wool'));
  });

  it('limits what is sent, and numbers values across records', () => {
    const long = 'x'.repeat(MAX_VALUE_LENGTH + 1);
    const observations = [
      value('model', 'description', long),
      value('model', 'weight', 1),
      value('variant', 'material', 'Wool')
    ];
    const batch = recordsToCheck(records.keys(), records, attributes, observations);
    const { request, numbered } = consistencyRequest(batch, attributes);
    const [first, second] = request.records;
    expect(first!.values[0]).toMatchObject({ number: 1, truncated: true });
    expect(first!.values[0]!.value).toHaveLength(MAX_VALUE_LENGTH);
    expect(second!.values.map(item => item.number)).toEqual([3, 4, 5]);
    expect(numbered.get(4)?.value).toBe('Wool');
    expect(request.attributes).toHaveLength(3);
  });
});

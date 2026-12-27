import { expect, it } from 'vitest';
import { validateDelivery } from './deliveryValidation';

const row = (entity_id: string, values: Record<string, unknown>) => ({
  entity_id,
  values,
  level: 1
});

it('checks exported values and keeps accepted rows in their original order', () => {
  const valid = row('valid', { title: '🚲', count: 0, enabled: false });
  const invalid = row('invalid', { title: 'Bike', count: '0', enabled: false });
  const result = validateDelivery(
    [valid, invalid, { ...valid, entity_id: 'also-valid' }],
    [
      {
        field: 'title',
        required: true,
        type: 'string',
        max_length: 1,
        allowed_values: ['🚲', 'bike']
      },
      { field: 'count', required: true, type: 'number' },
      { field: 'enabled', required: true, type: 'boolean' }
    ]
  );
  expect(result.accepted.map(entity => entity.entity_id)).toEqual(['valid', 'also-valid']);
  expect(result.rejectedRecords).toBe(1);
  expect(result.rejections).toEqual([
    { entity_id: 'invalid', field: 'title', reason: { code: 'max_length', limit: 1 } },
    { entity_id: 'invalid', field: 'title', reason: { code: 'allowed_values' } },
    { entity_id: 'invalid', field: 'count', reason: { code: 'type', expected: 'number' } }
  ]);
});

it('treats missing own values, null, whitespace and empty lists as empty', () => {
  const values = { optional: '  ', blank: '  ', nothing: null, empty: [] };
  const result = validateDelivery(
    [row('a', values)],
    [
      { field: 'optional', required: false, type: 'number' },
      ...['blank', 'nothing', 'empty', 'toString'].map(field => ({ field, required: true }))
    ]
  );
  expect(result.rejections.map(issue => issue.field)).toEqual([
    'blank',
    'nothing',
    'empty',
    'toString'
  ]);
  expect(result.rejections.every(issue => issue.reason.code === 'required')).toBe(true);
});

it('rejects a record without the category its channel requires, also without rules', () => {
  const kept = row('kept', { title: 'Bike' });
  const held = { ...row('held', { title: 'Bike' }), missing_category: true as const };
  expect(validateDelivery([kept, held], [])).toEqual({
    accepted: [kept],
    rejections: [{ entity_id: 'held', field: 'category', reason: { code: 'required' } }],
    rejectedRecords: 1
  });
});

it('distinguishes lists from objects and handles targets without any rules', () => {
  const entities = [row('a', { categories: ['one'], price: { amount: 1 } })];
  expect(validateDelivery(entities, []).accepted).toBe(entities);
  expect(
    validateDelivery(entities, [
      { field: 'categories', type: 'array', required: true },
      { field: 'price', type: 'object', required: true }
    ]).accepted
  ).toEqual(entities);
});

it('rejects a record with the message of each check it fails, also without rules', () => {
  const kept = row('kept', { title: 'Bike' });
  const failed_checks = [
    { name: 'Water', message: 'Too little' },
    { name: 'Weight', message: 'Too heavy' }
  ];
  expect(validateDelivery([kept, { ...row('held', {}), failed_checks }], [])).toEqual({
    accepted: [kept],
    rejections: failed_checks.map(({ name, message }) => ({
      entity_id: 'held',
      field: name,
      reason: { code: 'check', message }
    })),
    rejectedRecords: 1
  });
});

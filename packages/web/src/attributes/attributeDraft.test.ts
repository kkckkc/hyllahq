import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { codeFromLabel, configFrom, createPayload, draftFrom, emptyDraft } from './attributeDraft';

const base = {
  id: '1',
  workspace: 'default',
  code: 'c',
  label: 'C',
  description: '',
  group_ids: [],
  scope: { kind: 'global' as const },
  localizable: false,
  scopable: false,
  key_attribute: false,
  overridable: false,
  sort_order: 0,
  archived: false,
  created_at: '',
  updated_at: ''
};

describe('attribute draft', () => {
  it('suggests codes from labels', () => {
    expect(codeFromLabel('Net weight')).toBe('net_weight');
    expect(codeFromLabel('  Färg (primär) ')).toBe('farg_primar');
    expect(codeFromLabel('3D model')).toBe('d_model');
    expect(codeFromLabel('')).toBe('');
  });

  it('round-trips select options and marks them as saved', () => {
    const attribute: Attribute = {
      ...base,
      type: 'select',
      config: { options: [{ code: 'red', label: 'Red', retired: true }] }
    };
    const draft = draftFrom(attribute);
    expect(draft.options).toEqual([{ code: 'red', label: 'Red', retired: true, saved: true }]);
    expect(configFrom(draft)).toEqual({ options: [{ code: 'red', label: 'Red', retired: true }] });
  });

  it('round-trips table columns and keeps saved ones fixed', () => {
    const attribute: Attribute = {
      ...base,
      type: 'table',
      config: {
        columns: [
          { code: 'nutrient', label: 'Nutrient', kind: 'text', required: true },
          {
            code: 'size',
            label: 'Size',
            kind: 'select',
            required: false,
            options: [
              { code: 's', label: 'Small', retired: false },
              { code: 'm', label: 'm', retired: false }
            ]
          }
        ]
      }
    };
    const draft = draftFrom(attribute);
    expect(draft.columns.every(column => column.saved)).toBe(true);
    expect(draft.columns[1]?.options).toBe('s=Small, m');
    expect(configFrom(draft)).toEqual(attribute.config);
  });

  it('round-trips an entity reference', () => {
    const attribute: Attribute = {
      ...base,
      type: 'entity_reference',
      config: { entity_types: ['brand'], multiple: true }
    };
    expect(configFrom(draftFrom(attribute))).toEqual(attribute.config);
  });

  it('carries the locale and channel settings through the draft and the payload', () => {
    const attribute: Attribute = {
      ...base,
      type: 'text',
      config: {},
      localizable: true,
      scopable: true
    };
    const draft = draftFrom(attribute);
    expect(draft).toMatchObject({ localizable: true, scopable: true });
    expect(createPayload(draft)).toMatchObject({ localizable: true, scopable: true });
    expect(createPayload(emptyDraft())).toMatchObject({ localizable: false, scopable: false });
  });

  it('builds config per type', () => {
    const draft = { ...emptyDraft(), type: 'number' as const, decimals: 2, min: 0 };
    expect(configFrom(draft)).toEqual({ decimals: 2, min: 0 });
    expect(configFrom({ ...emptyDraft(), type: 'price', currencies: 'eur, sek ' })).toEqual({
      currencies: ['EUR', 'SEK']
    });
    expect(configFrom({ ...emptyDraft(), type: 'price' })).toEqual({});
    expect(
      configFrom({ ...emptyDraft(), type: 'measurement', family: 'weight', unit: 'kg' })
    ).toEqual({ family: 'weight', default_unit: 'kg' });
  });
});

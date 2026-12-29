import { codeFromLabel } from '@hyllahq/api-types/codeFromLabel';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import {
  configFrom,
  createPayload,
  draftFrom,
  draftPolicy,
  emptyDraft,
  moveSource
} from './attributeDraft';

const base = {
  id: '1',
  workspace: 'default',
  code: 'c',
  label: 'C',
  labels: {},
  description: '',
  group_ids: [],
  scope: { kind: 'global' as const },
  localizable: false,
  scopable: false,
  key_attribute: false,
  overridable: false,
  sources: ['ui', 'rule:*', '*'],
  own_sources: null,
  sources_from: { kind: 'default' as const },
  sort_order: 0,
  archived: false,
  created_at: '',
  updated_at: ''
};

describe('attribute draft', () => {
  it('round-trips a text pattern and a measurement range', () => {
    const text = draftFrom({
      ...base,
      type: 'text',
      config: {
        min_length: 2,
        pattern: '^[A-Z]+$',
        pattern_message: 'Capitals only'
      }
    });
    expect(text.pattern).toBe('^[A-Z]+$');
    expect(configFrom(text)).toEqual({
      min_length: 2,
      pattern: '^[A-Z]+$',
      pattern_message: 'Capitals only'
    });
    expect(configFrom({ ...text, pattern: '' })).toEqual({ min_length: 2 });

    const measurement = draftFrom({
      ...base,
      type: 'measurement',
      config: { family: 'length', default_unit: 'cm', min: 10, max: 200 }
    });
    expect(configFrom(measurement)).toEqual({
      family: 'length',
      default_unit: 'cm',
      min: 10,
      max: 200
    });
  });

  it('round-trips the rules of every type that has them', () => {
    const configs = [
      ['text', { format: 'gtin', unique: true, severity: 'warning' }],
      ['rich_text', { min_length: 10, max_length: 200 }],
      ['number', { decimals: 0, min: 1, unique: true }],
      [
        'measurement',
        {
          family: 'length',
          default_unit: 'cm',
          decimals: 2,
          severity: 'warning'
        }
      ],
      [
        'multi_select',
        {
          options: [{ code: 'a', label: 'A', retired: false }],
          min_items: 1,
          max_items: 2
        }
      ],
      ['date', { min: '2026-01-01', max: '2026-12-31', not_in_past: true }],
      ['price', { currencies: ['EUR'], min: 1, max: 99 }],
      [
        'table',
        {
          columns: [
            {
              code: 'size',
              label: 'Size',
              kind: 'text',
              required: false,
              max_length: 3,
              pattern: '^[SML]$'
            },
            {
              code: 'qty',
              label: 'Qty',
              kind: 'integer',
              required: true,
              min: 1,
              max: 9
            }
          ],
          severity: 'warning'
        }
      ]
    ] as const;
    for (const [type, config] of configs) {
      const attribute = { ...base, type, config } as unknown as Attribute;
      expect(configFrom(draftFrom(attribute))).toEqual(config);
    }
  });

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
    expect(configFrom(draft)).toEqual({
      options: [{ code: 'red', label: 'Red', retired: true }]
    });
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
    expect(createPayload(draft, null)).toMatchObject({
      localizable: true,
      scopable: true
    });
    expect(createPayload(emptyDraft(), null)).toMatchObject({
      localizable: false,
      scopable: false
    });
  });

  it('builds config per type', () => {
    const draft = {
      ...emptyDraft(),
      type: 'number' as const,
      decimals: 2,
      min: 0
    };
    expect(configFrom(draft)).toEqual({ decimals: 2, min: 0 });
    expect(configFrom({ ...emptyDraft(), type: 'price', currencies: 'eur, sek ' })).toEqual({
      currencies: ['EUR', 'SEK']
    });
    expect(configFrom({ ...emptyDraft(), type: 'price' })).toEqual({});
    expect(
      configFrom({
        ...emptyDraft(),
        type: 'measurement',
        family: 'weight',
        unit: 'kg'
      })
    ).toEqual({ family: 'weight', default_unit: 'kg' });
  });

  it('carries the ownership policy through the draft and the payload', () => {
    // A new attribute inherits
    expect(createPayload(emptyDraft(), null)).toMatchObject({ sources: null });
    expect(draftFrom({ ...base, type: 'text', config: {} }).sources).toBeNull();
    const attribute: Attribute = {
      ...base,
      type: 'text',
      config: {},
      sources: ['import:erp', 'ui'],
      own_sources: ['import:erp', 'ui'],
      sources_from: { kind: 'attribute' }
    };
    const draft = draftFrom(attribute);
    expect(draft.sources).toEqual(['import:erp', 'ui']);
    expect(createPayload(draft, null)).toMatchObject({
      sources: ['import:erp', 'ui']
    });
  });

  it('finds the precedence that applies, and the groups that would overlap', () => {
    const groups = [
      {
        id: 'g1',
        code: 'logistics',
        label: 'Logistics',
        sources: ['import:erp', 'ui']
      },
      { id: 'g2', code: 'marketing', label: 'Marketing', sources: ['ui'] },
      { id: 'g3', code: 'plain', label: 'Plain', sources: null }
    ];
    expect(draftPolicy({ sources: null, groupIds: ['g3', 'g1'] }, groups)).toMatchObject({
      sources: ['import:erp', 'ui'],
      origin: 'From the group Logistics',
      overlap: []
    });
    expect(draftPolicy({ sources: ['ui'], groupIds: ['g1', 'g2'] }, groups)).toMatchObject({
      origin: 'Its own',
      overlap: []
    });
    expect(draftPolicy({ sources: null, groupIds: ['g1', 'g2'] }, groups).overlap).toEqual([
      'Logistics',
      'Marketing'
    ]);
    expect(draftPolicy({ sources: null, groupIds: ['g3'] }, groups)).toMatchObject({
      sources: ['ui', 'rule:*', '*'],
      origin: 'The default'
    });
  });

  it('moves a source up and down, staying within the list', () => {
    expect(moveSource(['ui', 'import:erp', '*'], 1, -1)).toEqual(['import:erp', 'ui', '*']);
    expect(moveSource(['ui', 'import:erp', '*'], 1, 1)).toEqual(['ui', '*', 'import:erp']);
    expect(moveSource(['ui', 'import:erp'], 0, -1)).toEqual(['ui', 'import:erp']);
    expect(moveSource(['ui', 'import:erp'], 1, 1)).toEqual(['ui', 'import:erp']);
  });
});

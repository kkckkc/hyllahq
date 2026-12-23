import { describe, expect, it } from 'vitest';
import {
  describeChange,
  describeStateItem,
  describeSummary,
  matchingKinds,
  referencedRecords
} from './historyChanges';

const names = { attribute: (id: string) => (id === 'a1' ? 'Title' : id) };

describe('describeChange', () => {
  it('names the attribute and scope of a value, and marks proposals', () => {
    expect(
      describeChange(
        {
          kind: 'value',
          target_key: 'a1|sv||web|ui',
          old_value: { state: 'active', value: 'Sko' },
          new_value: { state: 'proposed', value: 'Känga' }
        },
        names
      )
    ).toEqual({
      kind: 'value',
      label: 'Title (sv, web)',
      before: 'Sko',
      after: 'Känga (proposed)'
    });
  });

  it('distinguishes text from numbers when a value changes type', () => {
    expect(
      describeChange(
        {
          kind: 'value',
          target_key: 'a1||||ui',
          old_value: { state: 'active', value: '12' },
          new_value: { state: 'active', value: 12 }
        },
        names
      )
    ).toMatchObject({ before: '"12"', after: '12' });
  });

  it('shows a dismissed conflict with its address and both values', () => {
    const values = { manual_value: 'Sko', upstream_value: 'Känga' };
    expect(
      describeChange(
        {
          kind: 'conflict',
          target_key: 'a1|sv|se||import:erp',
          old_value: { status: 'open', ...values },
          new_value: { status: 'dismissed', ...values }
        },
        names
      )
    ).toEqual({
      kind: 'conflict',
      label: 'Conflict: Title (sv, Catalog: se, import:erp)',
      before: 'Open',
      after: 'Dismissed (set by hand: Sko, upstream: Känga)'
    });
  });

  it('has no before for a created value and no after for a removed one', () => {
    const created = describeChange(
      {
        kind: 'value',
        target_key: 'a1||||ui',
        old_value: null,
        new_value: { state: 'active', value: 1 }
      },
      names
    );
    expect(created).toMatchObject({
      label: 'Title',
      before: undefined,
      after: '1'
    });
    const removed = describeChange(
      { kind: 'catalog', target_key: 'web', old_value: true, new_value: null },
      names
    );
    expect(removed).toMatchObject({
      label: 'Catalog web',
      before: 'In catalog',
      after: undefined
    });
  });

  it('reads fields, relations and identifiers', () => {
    expect(
      describeChange(
        {
          kind: 'field',
          target_key: 'family_id',
          old_value: 'f1',
          new_value: 'f2'
        },
        names
      )
    ).toMatchObject({ label: 'Family', before: 'f1', after: 'f2' });
    expect(
      describeChange(
        {
          kind: 'identifier',
          target_key: 'erp|42',
          old_value: null,
          new_value: { system: 'erp' }
        },
        names
      )
    ).toMatchObject({ label: 'Identifier in erp', after: '42' });
  });

  it('describes asset links and hides', () => {
    const state = {
      asset_id: 'x',
      asset_name: 'front.jpg',
      role: 'size_chart'
    };
    expect(
      describeChange({ kind: 'asset', target_key: 'l1', old_value: null, new_value: state }, names)
    ).toEqual({
      kind: 'asset',
      label: 'Asset',
      before: undefined,
      after: 'front.jpg as size chart'
    });
    expect(
      describeChange(
        {
          kind: 'asset_hidden',
          target_key: 'l1',
          old_value: state,
          new_value: null
        },
        names
      )
    ).toEqual({
      kind: 'asset_hidden',
      label: 'Inherited asset',
      before: 'front.jpg as size chart (hidden)',
      after: undefined
    });
  });

  it('shows records pinned in and excluded from smart categories', () => {
    const state = { override: 'pin', tree_code: 'master', code: 'sale', label: 'Sale' };
    expect(
      describeChange(
        {
          kind: 'category_override',
          target_key: 'c1',
          old_value: state,
          new_value: { ...state, override: 'exclude' }
        },
        names
      )
    ).toEqual({
      kind: 'category_override',
      label: 'Category override',
      before: 'Pinned · master / Sale',
      after: 'Excluded · master / Sale'
    });
  });

  it('names the channels an asset link is limited to', () => {
    const state = { asset_id: 'x', asset_name: 'front.jpg', role: 'gallery' };
    expect(
      describeChange(
        {
          kind: 'asset',
          target_key: 'l1',
          old_value: { ...state, channels: [] },
          new_value: { ...state, channels: ['amazon', 'web'] }
        },
        names
      )
    ).toMatchObject({
      before: 'front.jpg as gallery',
      after: 'front.jpg as gallery, only amazon, web'
    });
  });
});

describe('describeChange by attribute type', () => {
  const attributes: Record<string, { type: string; config: unknown }> = {
    price: { type: 'price', config: {} },
    material: {
      type: 'select',
      config: { options: [{ code: 'co', label: 'Cotton', retired: false }] }
    }
  };
  const typed = {
    attribute: (id: string) => id,
    attributeOf: (id: string) => attributes[id],
    resolve: { entity: (id: string) => (id === 'e1' ? 'Boot' : id === 'e2' ? 'Sock' : undefined) }
  };

  it('writes a price and an option label instead of the stored form', () => {
    expect(
      describeChange(
        {
          kind: 'value',
          target_key: 'price||||ui',
          old_value: null,
          new_value: { state: 'active', value: [{ amount: '12.50', currency: 'SEK' }] }
        },
        typed
      ).after
    ).toBe('12.5 SEK');
    expect(
      describeChange(
        {
          kind: 'value',
          target_key: 'material||||ui',
          old_value: null,
          new_value: { state: 'active', value: 'co' }
        },
        typed
      ).after
    ).toBe('Cotton');
  });

  it('names the records of a relation', () => {
    expect(
      describeChange(
        {
          kind: 'relation',
          target_key: 'accessory|e1|e2',
          old_value: null,
          new_value: { type_code: 'accessory', source_entity_id: 'e1', target_entity_id: 'e2' }
        },
        typed
      ).after
    ).toBe('accessory: Boot → Sock');
  });
});

describe('referencedRecords', () => {
  it('collects the records of relations and reference values', () => {
    const changes = [
      {
        kind: 'relation' as const,
        target_key: 'k',
        old_value: null,
        new_value: { source_entity_id: 'e1', target_entity_id: 'e2' }
      },
      {
        kind: 'value' as const,
        target_key: 'ref||||ui',
        old_value: null,
        new_value: { state: 'active', value: ['e3'] }
      }
    ];
    expect(
      referencedRecords(changes, id =>
        id === 'ref' ? { type: 'entity_reference', config: {} } : undefined
      )
    ).toEqual({ entity: ['e1', 'e2', 'e3'], asset: [] });
  });
});

describe('describeSummary', () => {
  it('says what a version did, and how much more there is', () => {
    expect(
      describeSummary(
        {
          change_count: 4,
          summary: [
            { kind: 'value', target_key: 'a1|sv||web|ui', action: 'changed' },
            { kind: 'field', target_key: 'status', action: 'added' }
          ]
        },
        names
      )
    ).toBe('Edited Title (sv, web) · Added Status · +2 more');
  });

  it('says that a record was created instead of naming its first fields', () => {
    expect(
      describeSummary(
        {
          change_count: 5,
          summary: [{ kind: 'field', target_key: 'entity_type_id', action: 'added' }]
        },
        names
      )
    ).toBe('Created the record');
  });

  it('falls back to the number of changes when none can be named', () => {
    expect(describeSummary({ change_count: 2, summary: [] }, names)).toBe('2 changes');
  });
});

describe('describeStateItem', () => {
  const item = (value: unknown, state = 'active') => ({
    kind: 'value' as const,
    target_key: 'a1||||ui',
    value: { state, value }
  });

  it('writes rich text out in full', () => {
    const long = 'word '.repeat(60).trim();
    expect(
      describeStateItem(item(`<p>${long}</p>`, 'proposed'), {
        ...names,
        attributeOf: () => ({ type: 'rich_text', config: {} })
      })
    ).toEqual({ label: 'Title', text: `${long} (proposed)` });
  });

  it('writes the rows of a table, a line each', () => {
    const config = {
      columns: [
        { code: 'm', label: 'Material', kind: 'text' },
        { code: 's', label: 'Size', kind: 'select', options: [{ code: 'l', label: 'Large' }] }
      ]
    };
    expect(
      describeStateItem(item([{ m: 'Wool', s: 'l' }, { m: 'Silk' }]), {
        ...names,
        attributeOf: () => ({ type: 'table', config })
      }).text
    ).toBe('Material: Wool, Size: Large\nMaterial: Silk');
  });

  it('names the status and the family', () => {
    const of = (target_key: string, value: string) =>
      describeStateItem(
        { kind: 'field', target_key, value },
        { ...names, family: id => (id === 'f1' ? 'Shoes' : undefined) }
      );
    expect(of('status', 'draft')).toEqual({ label: 'Status', text: 'Draft' });
    expect(of('family_id', 'f1')).toEqual({ label: 'Family', text: 'Shoes' });
  });
});

describe('matchingKinds', () => {
  it('names the kinds and record fields whose shown name matches', () => {
    expect(matchingKinds('')).toEqual([]);
    expect(matchingKinds(' STATUS ')).toEqual(['field:status']);
    expect(matchingKinds('asset')).toEqual(['asset', 'asset_hidden']);
    expect(matchingKinds('identifier')).toEqual(['identifier']);
    expect(matchingKinds('brand')).toEqual([]);
  });
});

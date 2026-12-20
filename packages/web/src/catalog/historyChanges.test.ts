import { describe, expect, it } from 'vitest';
import { describeChange } from './historyChanges';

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
    ).toMatchObject({ label: 'family', before: 'f1', after: 'f2' });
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

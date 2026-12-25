import type { AssetRequirementKey } from '../requirements/db/requirementsDatabase';
import { describe, expect, it } from 'vitest';
import {
  effectiveAttributeIds,
  effectiveRequirements,
  validateRequirements,
  withoutInherited,
  effectiveAssetRequirements,
  validateAssetRequirements,
  withoutInheritedAssets
} from './familyRules';

describe('effectiveAttributeIds', () => {
  const memberships = [
    { group_id: 'base', attribute_id: 'name' },
    { group_id: 'seo', attribute_id: 'title' },
    { group_id: 'seo', attribute_id: 'name' },
    { group_id: 'care', attribute_id: 'wash' },
    { group_id: 'other', attribute_id: 'unused' }
  ];

  it('combines base and family groups and de-duplicates shared attributes', () => {
    expect(effectiveAttributeIds(['base'], ['seo', 'care'], memberships, [])).toEqual([
      'name',
      'title',
      'wash'
    ]);
  });

  it('always includes the base groups', () => {
    expect(effectiveAttributeIds(['base'], [], memberships, [])).toEqual(['name']);
  });

  it('leaves out hidden attributes, whichever group they come from', () => {
    expect(effectiveAttributeIds(['base'], ['seo'], memberships, ['name'])).toEqual(['title']);
  });
});

describe('effectiveRequirements', () => {
  it('unions type and family requirements and flags inherited ones', () => {
    const result = effectiveRequirements(
      [{ channel: 'web', attribute_id: 'name' }],
      [
        { channel: 'web', attribute_id: 'name' },
        { channel: 'web', attribute_id: 'weight' },
        { channel: 'amazon', attribute_id: 'name' }
      ]
    );
    expect(result).toEqual([
      { channel: 'amazon', attribute_id: 'name', inherited: false },
      { channel: 'web', attribute_id: 'name', inherited: true },
      { channel: 'web', attribute_id: 'weight', inherited: false }
    ]);
  });

  it('never loosens: an empty family set keeps the type requirements', () => {
    expect(effectiveRequirements([{ channel: 'web', attribute_id: 'name' }], [])).toHaveLength(1);
  });
});

describe('withoutInherited', () => {
  it('drops what the type already requires', () => {
    expect(
      withoutInherited(
        [{ channel: 'web', attribute_id: 'name' }],
        [
          { channel: 'web', attribute_id: 'name' },
          { channel: 'web', attribute_id: 'weight' }
        ]
      )
    ).toEqual([{ channel: 'web', attribute_id: 'weight' }]);
  });
});

describe('validateRequirements', () => {
  it('reports unknown channels and attributes outside the set once', () => {
    const problems = validateRequirements(
      [
        { channel: 'nope', attribute_id: 'a' },
        { channel: 'nope', attribute_id: 'b' },
        { channel: 'web', attribute_id: 'a' }
      ],
      new Set(['a']),
      new Set(['web'])
    );
    expect(problems).toHaveLength(2);
  });

  it('accepts valid requirements', () => {
    expect(
      validateRequirements(
        [{ channel: 'web', attribute_id: 'a' }],
        new Set(['a']),
        new Set(['web'])
      )
    ).toEqual([]);
  });
});

const gallery: AssetRequirementKey = {
  channel: 'web',
  role_code: 'gallery',
  kind: 'image',
  min_count: 2,
  blocking: false
};

describe('effectiveAssetRequirements', () => {
  it('takes the stricter of type and family, with what the type asks for', () => {
    expect(
      effectiveAssetRequirements(
        [gallery],
        [
          { ...gallery, min_count: 1, blocking: true },
          { ...gallery, kind: 'video' }
        ]
      )
    ).toEqual([
      { ...gallery, blocking: true, inherited: { min_count: 2, blocking: false } },
      { ...gallery, kind: 'video', inherited: null }
    ]);
  });
});

describe('withoutInheritedAssets', () => {
  it('keeps only what goes beyond the type, as strict as the type', () => {
    expect(withoutInheritedAssets([gallery], [{ ...gallery, min_count: 1 }])).toEqual([]);
    expect(
      withoutInheritedAssets([gallery], [{ ...gallery, min_count: 1, blocking: true }])
    ).toEqual([{ ...gallery, blocking: true }]);
    expect(withoutInheritedAssets([], [gallery])).toEqual([gallery]);
  });
});

describe('validateAssetRequirements', () => {
  const channels = new Set(['web']);
  const check = (requirements: AssetRequirementKey[], single = false) =>
    validateAssetRequirements(requirements, channels, [
      { code: 'gallery', kinds: ['image'], single }
    ]);

  it('accepts a kind the role takes', () => expect(check([gallery])).toEqual([]));

  it('reports unknown channels, kinds the role does not take, and repeats', () => {
    expect(check([{ ...gallery, channel: 'nope' }])).toHaveLength(1);
    expect(check([{ ...gallery, kind: 'video' }])).toHaveLength(1);
    expect(check([gallery, { ...gallery, min_count: 1 }])).toHaveLength(1);
  });

  it('refuses more than one where the role holds one', () => {
    expect(check([gallery], true)).toHaveLength(1);
    expect(check([{ ...gallery, min_count: 1 }], true)).toEqual([]);
  });
});

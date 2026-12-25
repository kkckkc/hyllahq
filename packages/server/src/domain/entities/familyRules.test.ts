import { describe, expect, it } from 'vitest';
import {
  effectiveAttributeIds,
  effectiveRequirements,
  validateRequirements,
  withoutInherited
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

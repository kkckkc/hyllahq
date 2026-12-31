import { describe, expect, it } from 'vitest';
import { groupByOwner, ownerOf } from './channelRequirements';

const row = (attribute_id: string, entity_type_id: string, family_id: string | null = null) => ({
  attribute_id,
  entity_type_id,
  family_id
});
const types = [
  { id: 'product', label: 'Product' },
  { id: 'brand', label: 'Brand' }
];
const families = [{ id: 'apparel', label: 'Apparel' }];
const owners = groupByOwner(
  [row('material', 'product', 'apparel'), row('name', 'product'), row('brand', 'product')],
  types,
  families
);

describe('groupByOwner', () => {
  it('lists what sets something, the entity type before its families', () => {
    expect(
      owners.map(({ entityType, family, attributeIds }) => [entityType, family, attributeIds])
    ).toEqual([
      ['Product', null, ['name', 'brand']],
      ['Product', 'Apparel', ['material']]
    ]);
  });
});

describe('ownerOf', () => {
  const find = (familyId: string | null, attribute: string | null, entityTypeId = 'product') =>
    ownerOf(owners, { entityTypeId, familyId }, attribute);

  it('is the entity type for every family of it', () => {
    expect(find('apparel', 'name')?.familyId).toBeNull();
    expect(find('other', 'name')?.familyId).toBeNull();
  });

  it('is a family for its own records only', () => {
    expect(find('apparel', 'material')?.family).toBe('Apparel');
    expect(find('other', 'material')).toBeUndefined();
  });

  it('is nothing for what is not required, or of another type', () => {
    expect(find('apparel', 'weight')).toBeUndefined();
    expect(find('apparel', null)).toBeUndefined();
    expect(find(null, 'name', 'brand')).toBeUndefined();
  });
});

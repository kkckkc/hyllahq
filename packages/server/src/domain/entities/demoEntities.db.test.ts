import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { seedDemoAttributes } from '../attributes/demoAttributes';
import { seedDemoLocales } from '../locales/demoLocales';
import { seedDemoEntities } from './demoEntities';
import { demoProducts, testProducts } from './demoProducts';
import { seedDemoEntityTypes } from './demoEntityTypes';

const none = { products: 0, variants: 0, brands: 0, materials: 0 };

describe('demo entities', () => {
  let db: DatabaseAdapter;

  beforeEach(async () => {
    db = await createTestDatabase();
  });

  afterEach(() => db.core.close());

  it('does nothing without the product type', async () => {
    expect(await seedDemoEntities(db)).toEqual(none);
  });

  it('seeds the compact test catalog with the original ERP identifiers', async () => {
    await seedDemoLocales(db);
    await seedDemoAttributes(db);
    await seedDemoEntityTypes(db);

    expect(await seedDemoEntities(db, 'default', 'test')).toEqual({
      products: 5,
      variants: 9,
      brands: 6,
      materials: 10
    });
    expect(await seedDemoEntities(db, 'default', 'test')).toEqual(none);
    const type = (await db.entities.getEntityTypeByCode('default', 'product'))!;
    const { items, total } = await db.entities.searchEntities('default', {
      entity_type_id: type.id,
      limit: 50,
      offset: 0
    });
    expect(total).toBe(5);
    expect(testProducts).toEqual(demoProducts.slice(0, 5));
    expect(items.map(item => item.title)).toEqual(testProducts.map(product => product.name));
    for (const [index, product] of testProducts.entries()) {
      expect(await db.externalIdentifiers.findEntityId('default', 'erp', product.erpId)).toBe(
        items[index]!.entity.id
      );
    }
  });

  // Seeding the full catalog can exceed Vitest's default timeout on PostgreSQL in CI.
  it('creates products and variants once', { timeout: 20_000 }, async () => {
    await seedDemoLocales(db);
    await seedDemoAttributes(db);
    await seedDemoEntityTypes(db);

    const counts = await seedDemoEntities(db);
    expect(counts).toEqual({ products: 105, variants: 79, brands: 6, materials: 10 });
    expect(await seedDemoEntities(db)).toEqual(none);
    const channels = await db.locales.listChannels('default');
    expect(channels.map(channel => [channel.code, channel.catalog_code]).toSorted()).toEqual([
      ['print', null],
      ['web', 'retail']
    ]);
    expect(channels.find(channel => channel.code === 'web')?.locale_codes).toHaveLength(3);

    const types = await db.entities.listEntityTypes('default');
    const [type, brand, material] = types;
    const entities = await db.entities.listEntities('default', { entity_type_id: type!.id });
    const roots = entities.filter(entity => entity.parent_id === null);
    expect(roots).toHaveLength(105);
    expect(entities.filter(entity => entity.parent_id !== null)).toHaveLength(79);
    const [first, second, third] = roots;
    expect(await db.externalIdentifiers.listForEntity('default', first!.id)).toMatchObject([
      { system: 'erp', id: 'ITEM-0001' }
    ]);
    expect(await db.entities.listFamilies('default', type!.id)).toHaveLength(5);
    for (const [root, expected] of [
      [first!, ['retail']],
      [second!, ['retail', 'trade']],
      [third!, ['trade']]
    ] as const) {
      const catalogs = await db.catalogs.listForEntity('default', root.id);
      expect(catalogs.map(catalog => catalog.code)).toEqual(expected);
    }

    // The short description is overridable, and the first colour of each model overrides it
    const attributes = await db.attributes.listAttributes('default', false);
    const short = attributes.find(attribute => attribute.code === 'short_description');
    expect(short?.overridable).toBe(true);
    const holders = await db.values.listAttributeEntityIds('default', short!.id);
    const overriding = entities.filter(
      entity => entity.parent_id !== null && holders.includes(entity.id)
    );
    expect(overriding.length).toBeGreaterThan(0);

    const candidates = await db.values.listCandidates('default', [first!.id]);
    const manufacturer = attributes.find(attribute => attribute.code === 'manufacturer');
    const madeOf = attributes.find(attribute => attribute.code === 'made_of');
    const manufacturerId = candidates.find(value => value.attribute_id === manufacturer?.id)?.value;
    const materialIds = candidates.find(value => value.attribute_id === madeOf?.id)?.value;
    const names = async (typeId: string) => {
      const { items } = await db.entities.searchEntities('default', {
        entity_type_id: typeId,
        limit: 50,
        offset: 0
      });
      return new Map(items.map(item => [item.entity.id, item.title]));
    };
    expect((await names(brand!.id)).get(manufacturerId as string)).toBe('Nordkap');
    const materialNames = await names(material!.id);
    expect((materialIds as string[]).map(id => materialNames.get(id))).toEqual([
      'Ripstop nylon',
      'Recycled polyester'
    ]);

    // The catalog search has more than one page of titled product models.
    const allTitles = [];
    for (const offset of [0, 50, 100]) {
      const { items } = await db.entities.searchEntities('default', {
        entity_type_id: type!.id,
        limit: 50,
        offset
      });
      allTitles.push(...items.map(item => item.title));
    }
    expect(allTitles).toEqual(demoProducts.map(demo => demo.name));
  });
});

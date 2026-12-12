import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { seedDemoAttributes } from '../attributes/demoAttributes';
import { seedDemoLocales } from '../locales/demoLocales';
import { demoEntities, demoEntityCount, seedDemoEntities } from './demoEntities';
import { seedDemoEntityTypes } from './demoEntityTypes';

const total = demoEntityCount;

describe('demo entities', () => {
  let db: DatabaseAdapter;

  beforeEach(async () => {
    db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  });

  afterEach(() => db.core.close());

  it('does nothing without the product type', async () => {
    expect(await seedDemoEntities(db)).toBe(0);
  });

  it('creates products and variants once', async () => {
    await seedDemoLocales(db);
    await seedDemoAttributes(db);
    await seedDemoEntityTypes(db);

    expect(await seedDemoEntities(db)).toBe(total);
    expect(await seedDemoEntities(db)).toBe(0);

    const entities = await db.entities.listEntities('default', {});
    expect(entities).toHaveLength(total);
    // Two apparel models, with 2 colours and 5 sizes, and 1 colour and 1 size
    expect(entities.filter(entity => entity.parent_id !== null)).toHaveLength(9);
    expect(entities.filter(entity => entity.variant_definition_id !== null)).toHaveLength(
      total - 3
    );
    const [first] = entities;
    expect(await db.externalIdentifiers.listForEntity('default', first!.id)).toHaveLength(1);
    const [type] = await db.entities.listEntityTypes('default');
    expect(await db.entities.listFamilies('default', type!.id)).toHaveLength(2);

    // The short description is overridable, and the first colour of each model overrides it
    const attributes = await db.attributes.listAttributes('default', false);
    const short = attributes.find(attribute => attribute.code === 'short_description');
    expect(short?.overridable).toBe(true);
    const holders = await db.values.listAttributeEntityIds('default', short!.id);
    const overriding = entities.filter(
      entity => entity.parent_id !== null && holders.includes(entity.id)
    );
    expect(overriding.length).toBeGreaterThan(0);

    // Every product is titled by its name, the first key attribute
    const { items } = await db.entities.searchEntities('default', {
      entity_type_id: type!.id,
      limit: 50,
      offset: 0
    });
    expect(items.map(item => item.title)).toEqual(demoEntities.map(demo => demo.name));
  });
});

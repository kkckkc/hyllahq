import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { seedDemoAttributes } from '../attributes/demoAttributes';
import { seedDemoEntityTypes } from './demoEntityTypes';
import { createEntityTypeRegistry } from './entityTypeRegistry';

describe('entity type registry', () => {
  let db: DatabaseAdapter;

  beforeEach(async () => {
    db = await createTestDatabase();
  });

  afterEach(() => db.core.close());

  it('prefixes codes with the plugin and rejects bad or duplicate ones', () => {
    const registry = createEntityTypeRegistry();
    registry.register('dpp', { code: 'battery', label: 'Battery' });
    expect(registry.list().map(type => type.fullCode)).toEqual(['dpp.battery']);

    expect(() => registry.register('dpp', { code: 'battery', label: 'Again' })).toThrow(
      'already registered'
    );
    expect(() => registry.register('dpp', { code: 'dpp.battery', label: 'x' })).toThrow('Invalid');
    expect(() => registry.register('DPP', { code: 'x', label: 'x' })).toThrow('Invalid');
    expect(() => registry.register('a.b', { code: 'x', label: 'x' })).toThrow('Invalid');
  });

  it('creates types with a default family and base groups, once', async () => {
    await seedDemoAttributes(db);
    const registry = createEntityTypeRegistry();
    registry.register('dpp', {
      code: 'battery',
      label: 'Battery',
      baseGroups: ['general']
    });

    await registry.sync(db);
    await registry.sync(db);

    const types = await db.entities.listEntityTypes('default');
    expect(types).toMatchObject([{ code: 'dpp.battery', plugin: 'dpp', label: 'Battery' }]);
    const [type] = types;
    expect(await db.entities.listFamilies('default', type!.id)).toHaveLength(1);
    expect(await db.entities.listEntityTypeGroups('default')).toHaveLength(1);
  });

  it('follows label changes and fails on unknown groups or taken codes', async () => {
    const first = createEntityTypeRegistry();
    first.register('dpp', { code: 'battery', label: 'Battery' });
    await first.sync(db);

    const renamed = createEntityTypeRegistry();
    renamed.register('dpp', { code: 'battery', label: 'Battery pack' });
    await renamed.sync(db);
    expect((await db.entities.listEntityTypes('default'))[0]?.label).toBe('Battery pack');

    const unknownGroup = createEntityTypeRegistry();
    unknownGroup.register('dpp', {
      code: 'cell',
      label: 'Cell',
      baseGroups: ['nope']
    });
    await expect(unknownGroup.sync(db)).rejects.toThrow('unknown attribute group');
  });

  it("never takes over a type that is not the plugin's", async () => {
    const now = new Date();
    await db.entities.createEntityType({
      id: 'user-type',
      workspace_id: 'default',
      code: 'dpp.battery',
      label: 'Mine',
      plugin: null,
      sort_order: 0,
      created_at: now,
      updated_at: now
    });
    const registry = createEntityTypeRegistry();
    registry.register('dpp', { code: 'battery', label: 'Battery' });
    await expect(registry.sync(db)).rejects.toThrow('another owner');
  });
});

describe('demo entity types', () => {
  it('adds the demo types once, with groups for product and reference records', async () => {
    const db = await createTestDatabase();
    await seedDemoAttributes(db);

    expect(await seedDemoEntityTypes(db)).toBe(true);
    expect(await seedDemoEntityTypes(db)).toBe(false);

    const types = await db.entities.listEntityTypes('default');
    expect(types.map(({ code, icon }) => [code, icon])).toEqual([
      ['product', 'box'],
      ['brand', 'tag'],
      ['material', 'layers']
    ]);
    const links = await db.entities.listEntityTypeGroups('default');
    for (const type of types) {
      expect(await db.entities.getDefaultFamily('default', type.id)).not.toBeNull();
      expect(links.filter(link => link.owner_id === type.id)).toHaveLength(
        type.code === 'product' ? 5 : 1
      );
    }
    await db.core.close();
  });
});

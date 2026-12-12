import { attributeConfigSchemas } from '@hyllahq/api-types/attributesContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { demoGroups, seedDemoAttributes } from './demoAttributes';

const all = demoGroups.flatMap(group => group.attributes);

describe('demo attributes', () => {
  let db: DatabaseAdapter;

  beforeEach(async () => {
    db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  });

  afterEach(() => db.core.close());

  it('has valid, unique definitions covering every type', () => {
    for (const attribute of all) {
      const parsed = attributeConfigSchemas[attribute.type].safeParse(attribute.config ?? {});
      expect(parsed.success, attribute.code).toBe(true);
    }
    expect(new Set(all.map(a => a.code)).size).toBe(all.length);
    expect(new Set(all.map(a => a.type)).size).toBe(12);
  });

  it('creates everything once and never overwrites', async () => {
    expect(await seedDemoAttributes(db)).toEqual({
      groups: demoGroups.length,
      attributes: all.length,
      skipped: 0
    });

    const [first] = await db.attributes.listAttributes('default', true);
    await db.attributes.updateAttribute({
      ...first!,
      label: 'Changed',
      updated_at: new Date()
    });

    expect(await seedDemoAttributes(db)).toEqual({
      groups: 0,
      attributes: 0,
      skipped: all.length
    });
    expect((await db.attributes.listAttributes('default', true))[0]?.label).toBe('Changed');
    expect(await db.attributes.listGroups('default')).toHaveLength(demoGroups.length);
  });
});

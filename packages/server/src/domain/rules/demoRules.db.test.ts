import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { seededTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { seedDemoAttributes } from '../attributes/demoAttributes';
import { seedDemoEntities } from '../entities/demoEntities';
import { seedDemoEntityTypes } from '../entities/demoEntityTypes';
import { seedDemoLocales } from '../locales/demoLocales';
import { seedDemoRules } from './demoRules';
import { ruleProblems, wholeProblem } from './ruleValidation';

let db: DatabaseAdapter;

const createDatabase = seededTestDatabase(async seeded => {
  await seedDemoLocales(seeded);
  await seedDemoAttributes(seeded);
  await seedDemoEntityTypes(seeded);
  await seedDemoEntities(seeded, 'default', 'test');
});

beforeEach(async () => {
  db = await createDatabase();
});

afterEach(() => db.core.close());

describe('seedDemoRules', () => {
  it('adds rules of each status that can all be applied', async () => {
    const added = await seedDemoRules(db);
    const rules = await db.rules.listRules('default');
    expect(rules).toHaveLength(added);
    expect(new Set(rules.map(({ status }) => status))).toEqual(
      new Set(['active', 'paused', 'draft'])
    );
    for (const rule of rules) {
      expect([rule.code, wholeProblem(await ruleProblems(db, rule))]).toEqual([rule.code, null]);
    }
  });

  it('writes the values of the active rules, and proposes nothing', async () => {
    await seedDemoRules(db);
    const attributes = await db.attributes.listAttributes('default', false);
    const id = await db.externalIdentifiers.findEntityId('default', 'erp', 'ITEM-0001');
    const candidates = await db.values.listCandidates('default', [id!]);
    const written = candidates
      .filter(({ source }) => source.startsWith('rule:'))
      .map(({ attribute_id, source, value }) => ({
        attribute: attributes.find(attribute => attribute.id === attribute_id)?.code,
        source,
        value
      }))
      .toSorted((a, b) => a.source.localeCompare(b.source));
    expect(written).toEqual([
      {
        attribute: 'gross_weight',
        source: 'rule:gross_weight',
        value: { amount: 0.092, unit: 'kg' }
      },
      { attribute: 'country_of_origin', source: 'rule:origin_by_brand', value: 'NO' }
    ]);
    expect(await db.changeRequests.listRequests('default', { viewer: '' })).toEqual([]);
  });

  it('does nothing when there are rules', async () => {
    await seedDemoRules(db);
    expect(await seedDemoRules(db)).toBe(0);
  });
});

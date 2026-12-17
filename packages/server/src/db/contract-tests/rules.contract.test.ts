import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RuleDb } from '../../domain/rules/db/rulesDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`rules (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let typeId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      typeId = randomUUID();
      await db.entities.createEntityType({
        id: typeId,
        workspace_id: 'default',
        code: 'product',
        label: 'Product',
        plugin: null,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
    });
    afterEach(() => dispose());

    const rule = (code: string): RuleDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      entity_type_id: typeId,
      code,
      name: code,
      enabled: true,
      definition: {
        family_ids: [],
        target: { attribute_id: 'a', locales: ['*'], channels: ['*'] },
        action: { kind: 'default', value: { amount: 1, unit: 'kg' } }
      },
      created_at: now,
      updated_at: now
    });

    it('stores, updates and deletes rules in code order', async () => {
      const second = rule('second');
      const first = rule('first');
      await db.rules.createRule(second);
      await db.rules.createRule(first);
      expect(await db.rules.listRules('default')).toEqual([first, second]);

      const changed: RuleDb = {
        ...first,
        name: 'Renamed',
        enabled: false,
        definition: { ...first.definition, family_ids: ['f'] },
        updated_at: new Date('2026-01-02T00:00:00.000Z')
      };
      await db.rules.updateRule(changed);
      expect(await db.rules.getRule('default', first.id)).toEqual(changed);

      await db.rules.deleteRule('default', first.id);
      expect(await db.rules.getRule('default', first.id)).toBeNull();
    });

    it('refuses a second rule with the same code', async () => {
      await db.rules.createRule(rule('twice'));
      await expect(db.rules.createRule(rule('twice'))).rejects.toMatchObject({ code: 'unique' });
    });
  });
}

import { randomUUID } from 'node:crypto';
import type { Condition } from '@hyllahq/api-types/recordFilter';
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
        record_filter: {
          match: 'any',
          conditions: [
            {
              field: 'attribute',
              attribute_id: 'b',
              op: 'equals',
              value: { amount: 2, unit: 'kg' }
            }
          ]
        },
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
        definition: { ...first.definition, record_filter: { match: 'all', conditions: [] } },
        updated_at: new Date('2026-01-02T00:00:00.000Z')
      };
      await db.rules.updateRule(changed);
      expect(await db.rules.getRule('default', first.id)).toEqual(changed);

      await db.rules.deleteRule('default', first.id);
      expect(await db.rules.getRule('default', first.id)).toBeNull();
    });

    it('reads rules stored before they had a filter, and before conditions', async () => {
      const family: Condition = { field: 'family', op: 'any_of', values: ['f'] };
      const equals = { attribute_id: 'b', value: 'x' };
      const held: Condition = { field: 'attribute', op: 'equals', ...equals };
      for (const [code, form, conditions] of [
        ['none', { family_ids: [] }, []],
        ['families', { family_ids: ['f'] }, [family]],
        [
          'conditions',
          { family_ids: ['f'], conditions: [{ operator: 'equals', ...equals }] },
          [family, held]
        ]
      ] as const) {
        const old = rule(code);
        const { record_filter: _, ...rest } = old.definition;
        const definition = { ...form, ...rest } as unknown as RuleDb['definition'];
        await db.rules.createRule({ ...old, definition });
        expect((await db.rules.getRule('default', old.id))?.definition).toEqual({
          record_filter: { match: 'all', conditions },
          ...rest
        });
      }
    });

    it('refuses a second rule with the same code', async () => {
      await db.rules.createRule(rule('twice'));
      await expect(db.rules.createRule(rule('twice'))).rejects.toMatchObject({ code: 'unique' });
    });
  });
}

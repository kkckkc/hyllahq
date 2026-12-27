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
        locales: ['*'],
        channels: ['*'],
        mode: 'keep_in_sync',
        actions: [
          { kind: 'default', attribute_id: 'a', value: { amount: 1, unit: 'kg' } },
          { kind: 'derive', attribute_id: 'c', template: '{a}' }
        ]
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

    it('reads rules stored before they had several actions, a filter and conditions', async () => {
      const family: Condition = { field: 'family', op: 'any_of', values: ['f'] };
      const equals = { attribute_id: 'b', value: 'x' };
      const held: Condition = { field: 'attribute', op: 'equals', ...equals };
      const target = { attribute_id: 'a', locales: ['en'], channels: ['*'] };
      const action = { kind: 'derive', template: '{b}', mode: 'keep_in_sync' };
      for (const [code, form, conditions] of [
        ['filter', { record_filter: { match: 'all', conditions: [held] } }, [held]],
        ['none', { family_ids: [] }, []],
        ['families', { family_ids: ['f'] }, [family]],
        [
          'conditions',
          { family_ids: ['f'], conditions: [{ operator: 'equals', ...equals }] },
          [family, held]
        ]
      ] as const) {
        const old = rule(code);
        const definition = { ...form, target, action } as unknown as RuleDb['definition'];
        await db.rules.createRule({ ...old, definition });
        expect((await db.rules.getRule('default', old.id))?.definition).toEqual({
          record_filter: { match: 'all', conditions },
          locales: ['en'],
          channels: ['*'],
          mode: 'keep_in_sync',
          actions: [{ kind: 'derive', attribute_id: 'a', template: '{b}' }]
        });
      }
    });

    it('refuses a second rule with the same code', async () => {
      await db.rules.createRule(rule('twice'));
      await expect(db.rules.createRule(rule('twice'))).rejects.toMatchObject({ code: 'unique' });
    });
  });
}

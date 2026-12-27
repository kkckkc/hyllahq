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
      status: 'active',
      draft: null,
      updated_by: null,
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
        output: 'write',
        runs: 'on_change',
        actions: [
          { kind: 'default', attribute_id: 'a', value: { amount: 1, unit: 'kg' } },
          { kind: 'derive', attribute_id: 'c', template: '{a}' }
        ]
      },
      created_at: now,
      updated_at: now
    });

    it('queues records, and tells a claim that was overtaken', async () => {
      const entityId = randomUUID();
      const familyId = randomUUID();
      await db.entities.createFamily({
        id: familyId,
        workspace_id: 'default',
        entity_type_id: typeId,
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      await db.entities.createEntity({
        id: entityId,
        workspace_id: 'default',
        entity_type_id: typeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: now,
        updated_at: now
      });
      const later = new Date(now.getTime() + 60_000);
      const claim = (at: Date, name: string) => db.rules.claimStale(at, later, 10, name);

      // One that is gone is left out
      await db.rules.markStale('default', [entityId, 'gone'], 'one', now);
      const [taken, ...others] = await claim(now, 'first');
      expect(others).toEqual([]);
      expect(taken).toEqual({
        workspace_id: 'default',
        entity_id: entityId,
        token: 'one',
        claim: 'first',
        attempts: 0
      });
      expect(await claim(now, 'second')).toEqual([]);
      expect(await db.rules.holdsStale(taken!)).toBe(true);

      await db.rules.markStale('default', [entityId], 'two', now);
      expect(await db.rules.holdsStale(taken!)).toBe(false);
      await db.rules.clearStale(taken!);
      const [again] = await claim(now, 'second');
      expect(again?.token).toBe('two');
      await db.rules.retryStale({ ...again!, attempts: 1 }, now);
      const [retried] = await claim(now, 'third');
      expect(retried?.attempts).toBe(1);
      await db.rules.clearStale(retried!);
      expect(await claim(later, 'fourth')).toEqual([]);
    });

    it('stores, updates and deletes rules in code order', async () => {
      const second = rule('second');
      const first = rule('first');
      await db.rules.createRule(second);
      await db.rules.createRule(first);
      expect(await db.rules.listRules('default')).toEqual([
        { ...first, last_run: null },
        { ...second, last_run: null }
      ]);

      const changed: RuleDb = {
        ...first,
        name: 'Renamed',
        status: 'paused',
        updated_by: 'someone',
        definition: {
          ...first.definition,
          output: 'propose',
          runs: 'nightly',
          record_filter: { match: 'all', conditions: [] }
        },
        updated_at: new Date('2026-01-02T00:00:00.000Z')
      };
      await db.rules.updateRule(changed);
      expect(await db.rules.getRule('default', first.id)).toEqual({
        ...changed,
        last_run: null
      });

      await db.rules.deleteRule('default', first.id);
      expect(await db.rules.getRule('default', first.id)).toBeNull();
    });

    it('keeps a draft beside what is finished in it', async () => {
      const whole = rule('unfinished');
      const draft: RuleDb = {
        ...whole,
        status: 'draft',
        definition: { ...whole.definition, actions: [] },
        draft: {
          name: 'unfinished',
          record_filter: { match: 'all', conditions: [{ field: null }] },
          locales: [],
          channels: [],
          mode: 'fill_once',
          output: 'write',
          runs: 'on_change',
          actions: [{ kind: 'copy', from: { locale: '' } }]
        }
      };
      await db.rules.createRule(draft);
      expect(await db.rules.getRule('default', draft.id)).toEqual({ ...draft, last_run: null });
      await db.rules.updateRule(whole);
      expect(await db.rules.getRule('default', draft.id)).toEqual({ ...whole, last_run: null });
    });

    it('keeps the last run when the rule is saved, and only of the run that started last', async () => {
      const one = rule('one');
      await db.rules.createRule(one);
      const lastRun = async () => (await db.rules.getRule('default', one.id))?.last_run;
      const later = new Date(now.getTime() + 60_000);

      await db.rules.startRun('default', 'one', 'first', now);
      expect(await lastRun()).toEqual({ run_id: 'first', at: now, failed: null });
      await db.rules.finishRun('default', 'one', 'first', 2, later);
      await db.rules.updateRule({ ...one, name: 'Renamed' });
      expect(await lastRun()).toEqual({ run_id: 'first', at: later, failed: 2 });

      await db.rules.startRun('default', 'one', 'second', later);
      await db.rules.finishRun('default', 'one', 'first', 5, later);
      expect(await lastRun()).toEqual({ run_id: 'second', at: later, failed: null });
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
          output: 'write',
          runs: 'on_change',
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

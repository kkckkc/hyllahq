import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SignalAlertRuleDb } from '../../domain/signals/db/signalAlertsDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date(Date.UTC(2026, 0, 1, 12));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`signal alerts repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let typeId: string;
    let familyId: string;
    let first: string;
    let second: string;

    const record = async () => {
      const id = randomUUID();
      await db.entities.createEntity({
        id,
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
      return id;
    };

    const rule = (overrides: Partial<SignalAlertRuleDb> = {}): SignalAlertRuleDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      channel_code: 'web',
      kind: 'rating',
      locale: null,
      condition: { type: 'threshold', value: 4 },
      user_ids: ['someone'],
      enabled: true,
      created_at: now,
      updated_at: now,
      ...overrides
    });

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
      familyId = randomUUID();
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
      for (const code of ['web', 'print']) {
        await db.locales.createChannel({
          workspace_id: 'default',
          code,
          label: code,
          locale_codes: [],
          catalog_code: null,
          category_trees: [],
          syndication_level: null,
          currency_codes: [],
          attribute_mappings: [],
          templates: [],
          created_at: now
        });
      }
      first = await record();
      second = await record();
    });

    afterEach(() => dispose());

    it('keeps the rules of a channel and changes all but the signal they are about', async () => {
      const kept = rule();
      await db.signalAlerts.createAlertRule(kept);
      await db.signalAlerts.createAlertRule(rule({ channel_code: 'print' }));
      expect(await db.signalAlerts.listAlertRules('default', 'web')).toEqual([kept]);

      const changed = {
        ...kept,
        kind: 'search_rank' as const,
        locale: 'sv-SE',
        condition: { type: 'threshold' as const, value: 10 },
        user_ids: ['a', 'b'],
        enabled: false
      };
      await db.signalAlerts.updateAlertRule(changed);
      expect(await db.signalAlerts.getAlertRule('default', 'web', kept.id)).toEqual({
        ...changed,
        kind: 'rating'
      });
      expect(await db.signalAlerts.getAlertRule('default', 'print', kept.id)).toBeNull();
    });

    it('replaces the state of a record and removes it with the rule or the record', async () => {
      const saved = rule();
      await db.signalAlerts.createAlertRule(saved);
      const state = {
        rule_id: saved.id,
        entity_id: first,
        locale: '',
        breached: true,
        baseline: 4.5,
        date: '2026-03-01'
      };
      await db.signalAlerts.saveAlertStates([state, { ...state, entity_id: second }]);
      await db.signalAlerts.saveAlertStates([
        { ...state, breached: false, baseline: null, date: '2026-03-02' }
      ]);

      const states = await db.signalAlerts.listAlertStates([saved.id], [first, second]);
      expect(states).toHaveLength(2);
      expect(states.find(item => item.entity_id === first)).toMatchObject({
        breached: false,
        baseline: null,
        date: '2026-03-02'
      });
      expect(states.find(item => item.entity_id === second)).toMatchObject({ baseline: 4.5 });
      expect(await db.signalAlerts.listAlertStates([], [first])).toEqual([]);

      await db.signalAlerts.deleteAlertRule('default', 'web', saved.id);
      expect(await db.signalAlerts.listAlertStates([saved.id], [first, second])).toEqual([]);
    });
  });
}

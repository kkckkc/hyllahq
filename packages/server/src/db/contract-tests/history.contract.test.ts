import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EntityChangeDb } from '../../domain/history/db/historyDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const day = (n: number) => new Date(`2026-01-0${n}T12:00:00.000Z`);

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`version history (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    const changeSet = async (id: string, at: Date) => {
      const sequence = await db.values.nextSequence('default');
      await db.values.createChangeSet({
        id,
        workspace_id: 'default',
        sequence,
        actor: null,
        token: null,
        job: null,
        source: 'ui',
        message: id === 'c3' ? 'Restored version 1' : null,
        created_at: at
      });
      return sequence;
    };

    const change = (
      changeSetId: string,
      ordinal: number,
      overrides: Partial<EntityChangeDb> = {}
    ): EntityChangeDb => ({
      change_set_id: changeSetId,
      ordinal,
      workspace_id: 'default',
      entity_id: 'e1',
      kind: 'value',
      target_key: 'a1||||ui',
      old_value: null,
      new_value: { state: 'active', value: 'Shoe' },
      ...overrides
    });

    it('finds the version a record had at a sequence, among the changes that are visible', async () => {
      for (const id of ['c1', 'c2', 'c3', 'c4']) await changeSet(id, day(1));
      expect(await db.values.currentSequence('default')).toBe(4);
      expect(await db.values.currentSequence('unknown')).toBe(0);
      await db.history.insertChanges([
        change('c1', 0, { entity_id: 'other' }),
        change('c2', 0),
        change('c3', 0, { kind: 'asset_alt', target_key: 'link|sv', new_value: 'Sko' }),
        change('c4', 0)
      ]);
      const at = (sequence: number, locales?: string[]) =>
        db.history.latestVersionAt('default', 'e1', sequence, locales);
      expect([await at(1), await at(2), await at(3), await at(9)]).toEqual([null, 2, 3, 4]);
      expect(await at(3, ['en'])).toBe(2);
    });

    it('lists the versions of one record, newest first, with their change counts', async () => {
      await changeSet('c1', day(1));
      await changeSet('c2', day(2));
      await db.history.insertChanges([
        change('c1', 0),
        change('c1', 1, {
          kind: 'field',
          target_key: 'status',
          new_value: 'draft'
        }),
        change('c2', 0, {
          old_value: { state: 'active', value: 'Shoe' },
          new_value: { state: 'active', value: 'Boot' }
        }),
        change('c2', 1, { entity_id: 'other' })
      ]);

      const { items, total } = await db.history.listVersions('default', ['e1'], 10, 0);
      expect(total).toBe(2);
      expect(items.map(item => [item.sequence, item.change_count])).toEqual([
        [2, 1],
        [1, 2]
      ]);
      expect((await db.history.listVersions('default', ['e1'], 1, 1)).items[0]!.sequence).toBe(1);
    });

    it('stores JSON old and new values and reads one version', async () => {
      await changeSet('c1', day(1));
      await db.history.insertChanges([
        change('c1', 0),
        change('c1', 1, {
          kind: 'catalog',
          target_key: 'web',
          new_value: true
        })
      ]);

      const found = await db.history.listChangesAt('default', ['e1'], 1);
      expect(found!.version.change_count).toBe(2);
      expect(found!.changes.map(c => [c.kind, c.old_value, c.new_value])).toEqual([
        ['value', null, { state: 'active', value: 'Shoe' }],
        ['catalog', null, true]
      ]);
      expect(await db.history.listChangesAt('default', ['e1'], 9)).toBeNull();
    });

    it('lists what versions changed without the values', async () => {
      await changeSet('c1', day(1));
      await changeSet('c2', day(2));
      await changeSet('c3', day(3));
      await db.history.insertChanges([
        change('c1', 0),
        change('c2', 0, { new_value: null, old_value: 'x' }),
        change('c2', 1, { kind: 'asset_alt', target_key: 'l1|en' }),
        change('c2', 2, { entity_id: 'other' }),
        change('c3', 0, { kind: 'catalog', target_key: 'web', old_value: true, new_value: false })
      ]);

      const targets = await db.history.listChangeTargets('default', ['e1'], [2, 3], ['sv']);
      expect(targets).toEqual([
        {
          sequence: 2,
          entity_id: 'e1',
          kind: 'value',
          target_key: 'a1||||ui',
          had_old: true,
          has_new: false
        },
        {
          sequence: 3,
          entity_id: 'e1',
          kind: 'catalog',
          target_key: 'web',
          had_old: true,
          has_new: true
        }
      ]);
      expect(await db.history.listChangeTargets('default', ['e1'], [])).toEqual([]);
    });

    it('lists the changes between two sequences in order', async () => {
      await changeSet('c1', day(1));
      await changeSet('c2', day(2));
      await changeSet('c3', day(3));
      await db.history.insertChanges([
        change('c1', 0),
        change('c2', 0, { new_value: { state: 'active', value: 'Boot' } }),
        change('c3', 0, { new_value: { state: 'active', value: 'Sandal' } })
      ]);

      const between = await db.history.listChangesBetween('default', 'e1', 1, 3);
      expect(between.map(c => c.sequence)).toEqual([2, 3]);
    });

    it('pages through the value changes of one job run', async () => {
      for (const [id, job] of [
        ['c1', 'run'],
        ['c2', 'other'],
        ['c3', 'run']
      ] as const) {
        await db.values.createChangeSet({
          id,
          workspace_id: 'default',
          sequence: await db.values.nextSequence('default'),
          actor: null,
          token: null,
          job,
          source: 'ui',
          message: null,
          created_at: day(1)
        });
      }
      await db.history.insertChanges([
        change('c1', 0),
        change('c1', 2),
        change('c1', 3, { kind: 'field', target_key: 'status' }),
        change('c2', 0),
        change('c3', 0, { entity_id: 'e2' })
      ]);

      const first = await db.history.listValueChangesByJob('default', 'run', null, 2);
      expect(first.map(row => [row.change_set_id, row.ordinal])).toEqual([
        ['c1', 0],
        ['c1', 2]
      ]);
      const rest = await db.history.listValueChangesByJob('default', 'run', first[1]!, 2);
      expect(rest.map(row => [row.change_set_id, row.entity_id])).toEqual([['c3', 'e2']]);
    });

    it('logs all changes of records with their versions, newest version first', async () => {
      await changeSet('c1', day(1));
      await changeSet('c2', day(2));
      await db.history.insertChanges([
        change('c1', 0),
        change('c1', 1, { entity_id: 'e3' }),
        change('c2', 0, { kind: 'asset_alt', target_key: 'link|en' }),
        change('c2', 1, { entity_id: 'e2', old_value: { value: 1 }, new_value: null })
      ]);
      const log = await db.history.listChangeLog('default', ['e1', 'e2'], ['sv-SE']);
      expect(log).toMatchObject([
        { sequence: 2, entity_id: 'e2', old_value: { value: 1 }, new_value: null, source: 'ui' },
        { sequence: 1, entity_id: 'e1', new_value: { state: 'active', value: 'Shoe' } }
      ]);
      expect(log[0]!.created_at).toEqual(day(2));
      expect(await db.history.listChangeLog('default', ['e1', 'e2'])).toHaveLength(3);
    });

    it('applies alt-text locale limits before counting and paging versions', async () => {
      await changeSet('c1', day(1));
      await changeSet('c2', day(2));
      await changeSet('c3', day(3));
      const english = { kind: 'asset_alt', target_key: 'link|en' } as const;
      const swedish = { kind: 'asset_alt', target_key: 'link|sv-SE' } as const;
      await db.history.insertChanges([
        change('c1', 0),
        change('c2', 0, swedish),
        change('c2', 1, english),
        change('c3', 0, english)
      ]);

      const locales = ['sv-SE'];
      const { items, total } = await db.history.listVersions('default', ['e1'], 1, 0, locales);
      expect(total).toBe(2);
      expect(items).toMatchObject([{ sequence: 2, change_count: 1 }]);
      expect(await db.history.listChangesAt('default', ['e1'], 2, locales)).toMatchObject({
        version: { change_count: 1 },
        changes: [swedish]
      });
      expect(await db.history.listChangesAt('default', ['e1'], 3, locales)).toBeNull();
      expect(await db.history.listChangesBetween('default', 'e1', 1, 3, locales)).toMatchObject([
        swedish
      ]);
      expect((await db.history.listVersions('default', ['e1'], 10, 0, [])).items).toMatchObject([
        { sequence: 1, change_count: 1 }
      ]);
    });
  });
}

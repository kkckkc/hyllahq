import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SavedViewDb } from '../../domain/savedViews/db/savedViewsDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`saved views repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let anna: string;
    let bo: string;
    let typeId: string;

    const user = async (name: string) => {
      const id = randomUUID();
      await db.auth.createUser({
        id,
        username: `${name}_${id.slice(0, 8)}`,
        email: null,
        display_name: name,
        auth_provider: 'local',
        password_hash: null,
        is_active: true,
        is_admin: false,
        created_at: at(0),
        updated_at: at(0)
      });
      return id;
    };

    beforeEach(async () => {
      ({ db, dispose } = await create());
      anna = await user('Anna');
      bo = await user('Bo');
      typeId = randomUUID();
      await db.entities.createEntityType({
        id: typeId,
        workspace_id: 'default',
        code: 'product',
        label: 'Product',
        plugin: null,
        sort_order: 0,
        created_at: at(0),
        updated_at: at(0)
      });
    });

    afterEach(() => dispose());

    const view = (overrides: Partial<SavedViewDb> = {}): SavedViewDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      user_id: anna,
      entity_type_id: typeId,
      name: 'Drafts',
      visibility: 'private',
      record_filter: {
        match: 'any',
        conditions: [
          { field: 'status', op: 'any_of', values: ['draft'] },
          { field: 'attribute', attribute_id: 'a', op: 'equals', value: 3 }
        ]
      },
      list_options: { completeness_channel: 'web', completeness_locale: '' },
      columns: ['b', 'a'],
      created_at: at(1),
      updated_at: at(1),
      ...overrides
    });

    it('keeps the filters and columns, and lists own and shared views by name', async () => {
      const own = view();
      const shared = view({ user_id: bo, name: 'Alpha', visibility: 'workspace', columns: null });
      await db.savedViews.createView(own);
      await db.savedViews.createView(shared);
      await db.savedViews.createView(view({ user_id: bo, name: 'Hidden' }));

      expect(await db.savedViews.listViews('default', anna)).toEqual([shared, own]);
      expect(await db.savedViews.listViews('default', anna, 'other')).toEqual([]);
      const renamed = { ...own, name: 'Open', list_options: {}, columns: [], updated_at: at(2) };
      expect(await db.savedViews.updateView(renamed)).toBe(true);
      expect(await db.savedViews.getView('default', own.id)).toEqual(renamed);
    });

    it('saves a watch once, and updates it only from the state it was read in', async () => {
      const own = view();
      await db.savedViews.createView(own);
      const watch = { view_id: own.id, user_id: anna, match_ids: ['x'], checked_at: at(2) };
      await db.savedViews.createWatch(watch);
      await db.savedViews.createWatch({ ...watch, match_ids: [] });
      expect(await db.savedViews.getWatch(own.id, anna)).toEqual(watch);
      expect(await db.savedViews.listWatchedViewIds('default', anna)).toEqual([own.id]);

      const next = { ...watch, match_ids: ['x', 'y'], checked_at: at(3) };
      expect(await db.savedViews.updateWatch(next, at(1))).toBe(false);
      expect(await db.savedViews.updateWatch(next, at(2))).toBe(true);
      await db.savedViews.resetWatches(own.id, at(4));
      expect(await db.savedViews.getWatch(own.id, anna)).toMatchObject({ match_ids: null });
    });

    it('removes watches with the view and keeps what was said about it', async () => {
      const own = view({ visibility: 'workspace' });
      await db.savedViews.createView(own);
      for (const userId of [anna, bo]) {
        await db.savedViews.createWatch({
          view_id: own.id,
          user_id: userId,
          match_ids: [],
          checked_at: at(2)
        });
      }
      await db.savedViews.deleteOtherWatches(own.id, anna);
      expect(await db.savedViews.listWatches()).toEqual([
        { workspace_id: 'default', view_id: own.id, user_id: anna }
      ]);
      await db.notifications.createNotification({
        id: randomUUID(),
        workspace_id: 'default',
        user_id: anna,
        kind: 'view.changed',
        asset_id: null,
        change_request_id: null,
        view_id: own.id,
        job_run_id: null,
        params: null,
        title: 'Changed',
        body: '',
        dedupe_key: 'k',
        read_at: null,
        created_at: at(3)
      });

      expect(await db.savedViews.deleteView('default', own.id)).toBe(true);
      expect(await db.savedViews.listWatches()).toEqual([]);
      const inbox = await db.notifications.listNotifications('default', anna, {
        unreadOnly: false,
        limit: 10,
        offset: 0
      });
      expect(inbox.items).toMatchObject([{ title: 'Changed', view_id: null }]);
    });
  });
}

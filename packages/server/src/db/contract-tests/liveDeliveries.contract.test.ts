import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeliveryTargetDb } from '../../domain/deliveries/db/deliveriesDatabase';
import { newDeliveryRun } from '../../domain/deliveries/newDeliveryRun';
import type {
  LiveDeliveryDb,
  LiveRunDb
} from '../../domain/liveDeliveries/db/liveDeliveriesDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`live deliveries repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let user: string;

    const newTarget = async (channel_code: string, name: string) => {
      const target: DeliveryTargetDb = {
        id: randomUUID(),
        workspace_id: 'default',
        channel_code,
        name,
        method: 'file',
        format: 'json',
        locale: '',
        follows: 'live',
        config: {},
        validation_rules: [],
        output_template: null,
        gdsn: null,
        amazon: null,
        merchant: null,
        fast_path: null,
        secret_encrypted: null,
        enabled: true,
        owner_user_id: user,
        reach: null,
        created_at: at(0),
        updated_at: at(0)
      };
      await db.deliveries.createTarget(target);
      return target;
    };

    const delivery = (overrides: Partial<LiveDeliveryDb> = {}): LiveDeliveryDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      name: 'Feeds',
      selection: null,
      when_unmatched: 'remove',
      run_unchanged: false,
      owner_id: 'anna',
      pause_reason: null,
      created_at: at(0),
      updated_at: at(0),
      ...overrides
    });

    const run = (
      live_delivery_id: string,
      minute: number,
      more: Partial<LiveRunDb> = {}
    ): LiveRunDb => ({
      id: randomUUID(),
      live_delivery_id,
      job_run_id: randomUUID(),
      status: 'sent',
      reason: null,
      outcome: 'sent',
      created_at: at(minute),
      finished_at: at(minute),
      ...more
    });

    beforeEach(async () => {
      ({ db, dispose } = await create());
      user = randomUUID();
      await db.auth.createUser({
        id: user,
        username: 'anna',
        display_name: 'Anna',
        email: null,
        auth_provider: 'local',
        password_hash: null,
        is_admin: false,
        is_active: true,
        created_at: at(0),
        updated_at: at(0)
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
          created_at: at(0)
        });
      }
    });

    afterEach(() => dispose());

    it('pauses a channel once, and keeps that when the channel is changed', async () => {
      const paused = async () => (await db.locales.getChannel('default', 'web'))!.paused;
      const set = (pause: { at: Date; by: string } | null) =>
        db.locales.setChannelPause('default', 'web', pause);
      expect(await paused()).toBeNull();
      expect(await set(null)).toBe(false);
      expect(await set({ at: at(1), by: user })).toBe(true);
      expect(await set({ at: at(2), by: user })).toBe(false);
      const [print, web] = await db.locales.listChannels('default');
      expect(print!.paused).toBeNull();
      await db.locales.updateChannel('default', 'web', { ...web!, label: 'Renamed' });
      expect(await paused()).toEqual({ at: at(1), by: user, by_name: 'Anna' });
      expect(await db.locales.isChannelPaused('default', 'web')).toBe(true);
      expect(await db.locales.isChannelPaused('default', 'print')).toBe(false);
      expect(await set(null)).toBe(true);
      expect(await paused()).toBeNull();
    });

    it('lists the runs of a channel, and those a pause held back last', async () => {
      const one = await newTarget('web', 'One');
      const two = await newTarget('web', 'Two');
      const elsewhere = await newTarget('print', 'Three');
      const add = async (
        target: DeliveryTargetDb,
        minute: number,
        more: Partial<ReturnType<typeof newDeliveryRun>> = {}
      ) => {
        const made = newDeliveryRun({
          target_id: target.id,
          job_run_id: null,
          trigger_kind: 'manual',
          status: 'succeeded',
          created_at: at(minute),
          ...more
        });
        await db.deliveries.createRun(made);
        return made.id;
      };
      const paused = { reason: 'paused' as const };
      const ids = [
        await add(one, 1, paused),
        await add(two, 2, paused),
        await add(two, 3),
        await add(one, 4, paused),
        await add(one, 5, { reason: 'in_progress' }),
        await add(one, 6, { fast_path: true }),
        await add(one, 7, { delist: true, ...paused })
      ];
      await add(elsewhere, 8, paused);
      const page = await db.deliveries.listChannelRuns('default', 'web', { offset: 1, limit: 2 });
      expect(page.total).toBe(7);
      expect(page.runs.map(({ id }) => id)).toEqual([ids[5], ids[4]]);
      const held = await db.deliveries.heldRuns('default', 'web');
      expect(held.map(({ id }) => id)).toEqual([ids[3]]);
      expect((await db.deliveries.latestRun(two.id, false))?.id).toBe(ids[2]);
      expect(await db.deliveries.comparableRun(one.id, '')).toBeNull();
    });

    it('keeps what is delivered to targets of several channels', async () => {
      const web = await newTarget('web', 'Shop');
      const print = await newTarget('print', 'Catalog');
      const feeds = delivery({
        selection: {
          entity_type_id: 'type',
          record_filter: { match: 'all', conditions: [{ field: 'text', text: 'shirt' }] }
        }
      });
      const empty = delivery({ name: 'Empty' });
      for (const one of [feeds, empty]) await db.liveDeliveries.createDelivery(one);
      await db.liveDeliveries.setTargets(feeds.id, [web.id, print.id]);

      expect(await db.liveDeliveries.listDeliveries('default')).toEqual([empty, feeds]);
      expect(await db.liveDeliveries.listDeliveries('default', 'print')).toEqual([feeds]);
      expect(await db.liveDeliveries.listDeliveries('other')).toEqual([]);
      expect(await db.liveDeliveries.listTargets(feeds.id)).toEqual([print, web]);
      expect(await db.liveDeliveries.getDeliveryOfTarget(web.id)).toEqual(feeds);

      const changed: LiveDeliveryDb = {
        ...feeds,
        name: 'All',
        selection: null,
        when_unmatched: 'keep',
        run_unchanged: true,
        owner_id: 'bo',
        pause_reason: 'no_targets',
        updated_at: at(1)
      };
      await db.liveDeliveries.updateDelivery(changed);
      expect(await db.liveDeliveries.getDelivery(feeds.id)).toEqual(changed);
      expect(
        await db.core.transaction(tx => tx.liveDeliveries.getDeliveryForUpdate(feeds.id))
      ).toEqual(changed);
      await db.liveDeliveries.deleteDelivery(feeds.id);
      expect(await db.liveDeliveries.getDeliveryOfTarget(web.id)).toBeNull();
      expect(await db.deliveries.getTargetById(web.id)).toEqual(web);
    });

    it('has each target in one live delivery at most', async () => {
      const web = await newTarget('web', 'Shop');
      const print = await newTarget('print', 'Catalog');
      const [one, two] = [delivery(), delivery({ name: 'Other' })];
      for (const live of [one, two]) await db.liveDeliveries.createDelivery(live);
      await db.liveDeliveries.setTargets(one.id, [web.id]);
      await expect(
        db.core.transaction(tx => tx.liveDeliveries.setTargets(two.id, [print.id, web.id]))
      ).rejects.toMatchObject({ code: 'unique' });
      await db.liveDeliveries.setTargets(one.id, [print.id]);
      await db.liveDeliveries.setTargets(two.id, [web.id]);
      expect(await db.liveDeliveries.getDeliveryOfTarget(web.id)).toEqual(two);
      await db.deliveries.deleteTarget('default', 'web', web.id);
      expect(await db.liveDeliveries.listTargets(two.id)).toEqual([]);
    });

    it('records each job run once, with what it did for each target', async () => {
      const web = await newTarget('web', 'Shop');
      const print = await newTarget('print', 'Catalog');
      const live = delivery();
      await db.liveDeliveries.createDelivery(live);
      const old = run(live.id, 1);
      const newer = run(live.id, 2, { status: 'skipped', outcome: 'skipped' });
      const running = run(live.id, 3, { status: 'running', outcome: null, finished_at: null });
      for (const one of [old, newer, running]) {
        expect(await db.liveDeliveries.createRun(one)).toBe(true);
      }
      expect(await db.liveDeliveries.createRun({ ...old, id: randomUUID() })).toBe(false);
      expect(await db.liveDeliveries.getRunByJob(old.job_run_id)).toEqual(old);
      expect(await db.liveDeliveries.unfinishedRuns(live.id)).toEqual([running]);
      expect(await db.liveDeliveries.previousRun(running)).toEqual(newer);
      expect(await db.liveDeliveries.previousRun(old)).toBeNull();
      expect(await db.liveDeliveries.listRuns(live.id, 1, 1)).toEqual({ items: [newer], total: 3 });

      const started = [web, print].map(target =>
        newDeliveryRun({
          target_id: target.id,
          job_run_id: null,
          trigger_kind: 'schedule',
          live_run_id: running.id,
          created_at: at(3)
        })
      );
      for (const one of started) await db.deliveries.createRun(one);
      expect(await db.liveDeliveries.targetRuns([running.id, old.id])).toEqual([
        { channel_code: 'print', target_name: 'Catalog', run: started[1] },
        { channel_code: 'web', target_name: 'Shop', run: started[0] }
      ]);

      const failed: LiveRunDb = {
        ...running,
        status: 'failed',
        reason: 'error',
        outcome: 'failed',
        finished_at: at(4)
      };
      await db.liveDeliveries.updateRun(failed);
      expect(
        await db.core.transaction(tx => tx.liveDeliveries.getRunForUpdate(running.id))
      ).toEqual(failed);

      // The newest one stays to compare with, and deliveries outlive the run that started them
      expect(await db.liveDeliveries.deleteRunsBefore(at(9))).toBe(2);
      expect((await db.liveDeliveries.listRuns(live.id, 9, 0)).items).toEqual([failed]);
      await db.liveDeliveries.deleteDelivery(live.id);
      expect(await db.deliveries.getRun(web.id, started[0]!.id)).toEqual({
        ...started[0],
        live_run_id: null
      });
    });
  });
}

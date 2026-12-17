import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChannelSignalDb, SignalFilter } from '../../domain/signals/db/signalsDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date(Date.UTC(2026, 0, 1, 12));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`signals repository (${driver})`, () => {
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

    const signal = (overrides: Partial<ChannelSignalDb> = {}): ChannelSignalDb => ({
      workspace_id: 'default',
      entity_id: first,
      channel_code: 'web',
      locale: '',
      kind: 'rating',
      date: '2026-03-01',
      value_number: 4.5,
      value_text: null,
      received_at: now,
      ...overrides
    });

    const list = (entity: string, filter: SignalFilter = {}, limit = 100, offset = 0) =>
      db.signals.listSignals('default', entity, filter, { limit, offset });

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

    it('replaces the signal of the same record, channel, locale, kind and date', async () => {
      await db.signals.upsertSignals([signal({ value_number: 1 })]);
      const later = signal({ value_number: 2, received_at: new Date(now.getTime() + 1000) });
      await db.signals.upsertSignals([later]);

      expect(await list(first)).toEqual({ items: [later], total: 1 });
    });

    it('filters and pages, newest date first', async () => {
      const old = signal({ date: '2026-01-01' });
      const status = signal({
        kind: 'listing_status',
        value_number: null,
        value_text: 'live',
        locale: 'sv-SE'
      });
      const english = signal({ locale: 'en' });
      const print = signal({ channel_code: 'print', date: '2026-02-01' });
      await db.signals.upsertSignals([old, status, english, print, signal({ entity_id: second })]);

      expect(await list(first)).toEqual({ items: [english, status, print, old], total: 4 });
      expect(await list(first, {}, 2, 1)).toEqual({ items: [status, print], total: 4 });
      expect((await list(first, { channelCode: 'print' })).items).toEqual([print]);
      expect((await list(first, { kind: 'listing_status' })).items).toEqual([status]);
      expect((await list(first, { locale: '' })).items).toEqual([print, old]);
      expect((await list(first, { locales: ['en'] })).items).toEqual([english, print, old]);
      expect((await list(first, { locales: [] })).items).toEqual([print, old]);
      expect((await list(first, { from: '2026-02-01', to: '2026-02-01' })).items).toEqual([print]);
    });

    it('moves signals to another record, which keeps its own where both have one', async () => {
      await db.signals.upsertSignals([
        signal({ value_number: 1 }),
        signal({ date: '2026-02-01', value_number: 2 }),
        signal({ entity_id: second, value_number: 3 })
      ]);
      await db.signals.moveSignals('default', first, second);

      expect((await list(second)).items.map(item => item.value_number)).toEqual([3, 2]);
    });

    it('deletes signals about days before a date', async () => {
      await db.signals.upsertSignals([
        signal({ date: '2025-12-31' }),
        signal({ date: '2026-01-01' })
      ]);

      expect(await db.signals.deleteSignalsBefore('2026-01-01')).toBe(1);
      expect((await list(first)).items.map(item => item.date)).toEqual(['2026-01-01']);
    });

    it('deletes signals with their record and their channel', async () => {
      await db.signals.upsertSignals([
        signal(),
        signal({ channel_code: 'print' }),
        signal({ entity_id: second })
      ]);
      await db.locales.deleteChannel('default', 'print');
      expect((await list(first)).total).toBe(1);

      await db.entities.deleteEntity('default', second);
      expect((await list(second)).total).toBe(0);
    });
  });
}

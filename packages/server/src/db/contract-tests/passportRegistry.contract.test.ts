import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LotDb } from '../../domain/lots/db/lotsDatabase';
import type {
  PassportRegistrationDb,
  PassportRegistryDb,
  RegistrySubmissionDb
} from '../../domain/passports/db/passportRegistryDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const T0 = new Date('2026-12-24T10:00:00.000Z');
const T1 = new Date('2026-12-24T11:00:00.000Z');
const T2 = new Date('2026-12-24T12:00:00.000Z');

const registry: PassportRegistryDb = {
  workspace_id: 'default',
  channel_code: 'dpp',
  environment: 'acceptance',
  registrant: 'Brand AB',
  client_id: null,
  key_id: null,
  key_public: null,
  key_secret: null,
  key_created_at: null,
  next_key_id: 'kid',
  next_key_public: 'pem',
  next_key_secret: 'secret',
  next_key_created_at: T0,
  auto_since: null,
  connected_at: null,
  connection_error: null,
  updated_at: T0
};

const registration = (
  id: string,
  more: Partial<PassportRegistrationDb> = {}
): PassportRegistrationDb => ({
  id,
  workspace_id: 'default',
  channel_code: 'dpp',
  environment: 'acceptance',
  record_id: 'record',
  item_id: `item-${id}`,
  serial: `SN-${id}`,
  identifier: `https://pim.example/${id}`,
  status: 'queued',
  registration_id: null,
  problems: [],
  submission_id: null,
  created_at: T0,
  updated_at: T0,
  registered_at: null,
  ...more
});

const submission: RegistrySubmissionDb = {
  id: 's1',
  workspace_id: 'default',
  channel_code: 'dpp',
  environment: 'acceptance',
  idempotency_key: 'k1',
  body: '{"a":1}',
  status: 'sending',
  task_id: null,
  attempt: 1,
  polls: 0,
  created_at: T0,
  updated_at: T0
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`passport registry (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      for (const code of ['dpp', 'other']) {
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
          created_at: T0
        });
      }
    });

    afterEach(() => dispose());

    const list = (filter = {}) =>
      db.passportRegistry.listRegistrations('default', 'dpp', 'acceptance', {
        limit: 10,
        ...filter
      });

    it('saves and changes how a channel reaches the registry', async () => {
      expect(await db.passportRegistry.getRegistry('default', 'dpp')).toBeNull();
      await db.passportRegistry.saveRegistry(registry);
      expect(await db.passportRegistry.getRegistry('default', 'dpp')).toEqual(registry);

      const connected: PassportRegistryDb = {
        ...registry,
        environment: 'production',
        client_id: 'client',
        key_id: 'kid',
        key_public: 'pem',
        key_secret: 'secret',
        key_created_at: T0,
        next_key_id: null,
        next_key_public: null,
        next_key_secret: null,
        next_key_created_at: null,
        auto_since: T1,
        connected_at: T1,
        connection_error: 'Denied',
        updated_at: T1
      };
      await db.passportRegistry.saveRegistry(connected);
      expect(await db.passportRegistry.listRegistries()).toEqual([connected]);
      await expect(
        db.passportRegistry.saveRegistry({ ...registry, channel_code: 'nope' })
      ).rejects.toMatchObject({ code: 'foreign' });
    });

    it('queues an item once in an environment, and again only when it did not go through', async () => {
      const { passportRegistry } = db;
      expect(await passportRegistry.queueRegistration(registration('a'))).toBe(true);
      const again = registration('b', {
        item_id: 'item-a',
        channel_code: 'other',
        identifier: 'https://pim.example/new',
        updated_at: T1
      });
      expect(await passportRegistry.queueRegistration(again)).toBe(false);
      const problems = [{ kind: 'missing' as const, field: 'Weight', message: '' }];
      expect(
        await passportRegistry.settleRegistration(
          'a',
          'queued',
          { status: 'not_ready', problems },
          T1
        )
      ).toBe(true);
      expect(await list()).toEqual([
        registration('a', { status: 'not_ready', problems, updated_at: T1 })
      ]);
      expect(await passportRegistry.queueRegistration(again)).toBe(true);
      expect(await list()).toEqual([]);
      expect(
        await passportRegistry.listItemRegistrations('default', 'acceptance', ['item-a', 'x'])
      ).toEqual([{ ...again, id: 'a', created_at: T0 }]);
      expect(
        await passportRegistry.listItemRegistrations('default', 'production', ['item-a'])
      ).toEqual([]);
      expect(await passportRegistry.listItemRegistrations('default', 'acceptance', [])).toEqual([]);
      expect(
        await passportRegistry.queueRegistration(registration('c', { environment: 'production' }))
      ).toBe(true);
    });

    it('claims, settles, counts and pages registrations', async () => {
      const { passportRegistry } = db;
      for (const id of ['a', 'b', 'c']) {
        await passportRegistry.queueRegistration(registration(id));
      }
      expect(await passportRegistry.claimRegistration('a', 's1', 'https://pim.example/A', T1)).toBe(
        true
      );
      expect(await passportRegistry.claimRegistration('a', 's2', 'x', T1)).toBe(false);
      expect(await passportRegistry.listSubmissionRegistrations('s1')).toEqual([
        registration('a', {
          status: 'submitted',
          submission_id: 's1',
          identifier: 'https://pim.example/A',
          updated_at: T1
        })
      ]);
      const outcome = {
        status: 'registered' as const,
        registration_id: 'URI-1',
        submission_id: 's1',
        registered_at: T2
      };
      expect(await passportRegistry.settleRegistration('a', 'queued', outcome, T2)).toBe(false);
      expect(await passportRegistry.settleRegistration('a', 'submitted', outcome, T2)).toBe(true);
      expect(await list({ status: 'registered' })).toMatchObject([{ id: 'a', ...outcome }]);
      expect(await passportRegistry.queueRegistration(registration('a'))).toBe(false);

      expect((await list({ after: 'a', limit: 1 })).map(row => row.id)).toEqual(['b']);
      expect(await list({ record_id: 'other' })).toEqual([]);
      expect(await passportRegistry.countRegistrations('default', 'dpp', 'acceptance')).toEqual({
        queued: 2,
        submitted: 0,
        registered: 1,
        not_ready: 0,
        failed: 0
      });
    });

    it('queues again what was not ready for a while', async () => {
      const { passportRegistry } = db;
      for (const [id, at] of [
        ['a', T0],
        ['b', T2]
      ] as const) {
        await passportRegistry.queueRegistration(registration(id));
        await passportRegistry.settleRegistration(id, 'queued', { status: 'not_ready' }, at);
      }
      expect(await passportRegistry.requeueNotReady('default', 'dpp', 'acceptance', T1, T2)).toBe(
        1
      );
      expect((await list({ status: 'queued' })).map(row => row.id)).toEqual(['a']);
    });

    it('lists the active serial items that are not registered', async () => {
      const { passportRegistry } = db;
      const base = { workspace_id: 'default', created_at: T0, updated_at: T0 };
      await db.entities.createEntityType({
        ...base,
        id: 'type',
        code: 'battery',
        label: 'Battery',
        plugin: null,
        sort_order: 0
      });
      await db.entities.createFamily({
        ...base,
        id: 'family',
        entity_type_id: 'type',
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0
      });
      for (const id of ['r1', 'r2']) {
        await db.entities.createEntity({
          ...base,
          id,
          entity_type_id: 'type',
          family_id: 'family',
          parent_id: null,
          variant_definition_id: null,
          axis_key: null,
          status: 'draft'
        });
      }
      const lot = (id: string, more: Partial<LotDb> = {}): LotDb => ({
        id,
        workspace_id: 'default',
        kind: 'serial',
        entity_id: 'r1',
        code: id,
        parent_lot_id: null,
        status: 'active',
        created_at: T0,
        updated_at: T0,
        ...more
      });
      for (const one of [
        lot('l1'),
        lot('l2', { created_at: T2 }),
        lot('l3', { entity_id: 'r2' }),
        lot('l4', { kind: 'batch' }),
        lot('l5', { status: 'archived' }),
        lot('l6')
      ]) {
        await db.lots.createLot(one);
      }
      await passportRegistry.queueRegistration(registration('a', { item_id: 'l1' }));
      await passportRegistry.queueRegistration(registration('b', { item_id: 'l6' }));
      await passportRegistry.settleRegistration('b', 'queued', { status: 'failed' }, T1);
      const ids = async (filter: object) =>
        (
          await passportRegistry.listUnregisteredItems('default', 'acceptance', {
            retry: false,
            limit: 10,
            ...filter
          })
        ).map(({ id }) => id);
      expect(await ids({})).toEqual(['l2', 'l3']);
      expect(await ids({ retry: true })).toEqual(['l2', 'l3', 'l6']);
      expect(await ids({ since: T1 })).toEqual(['l2']);
      expect(await ids({ record_id: 'r2' })).toEqual(['l3']);
      expect(await ids({ retry: true, after: 'l2', limit: 1 })).toEqual(['l3']);
    });

    it('moves a submission on only from where it was read', async () => {
      const { passportRegistry } = db;
      await passportRegistry.createSubmission(submission);
      expect(await passportRegistry.getSubmission('s1')).toEqual(submission);
      const sent: RegistrySubmissionDb = {
        ...submission,
        status: 'processing',
        task_id: 'task',
        updated_at: T1
      };
      expect(await passportRegistry.updateSubmission(sent, submission)).toBe(true);
      expect(await passportRegistry.updateSubmission(sent, submission)).toBe(false);
      expect(await passportRegistry.listOpenSubmissions('default', 'dpp')).toEqual([sent]);
      const anew = { ...sent, status: 'sending' as const, idempotency_key: 'k2', attempt: 2 };
      expect(await passportRegistry.updateSubmission(anew, sent)).toBe(true);
      expect(
        await passportRegistry.updateSubmission({ ...anew, status: 'done' }, { ...anew })
      ).toBe(true);
      expect(await passportRegistry.listOpenSubmissions('default', 'dpp')).toEqual([]);
    });

    it('goes with the channel', async () => {
      await db.passportRegistry.saveRegistry(registry);
      await db.passportRegistry.queueRegistration(registration('a'));
      await db.passportRegistry.createSubmission(submission);
      await db.locales.deleteChannel('default', 'dpp');
      expect(await db.passportRegistry.listRegistries()).toEqual([]);
      expect(await list()).toEqual([]);
      expect(await db.passportRegistry.getSubmission('s1')).toBeNull();
    });
  });
}

import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  ChangeRequestDb,
  ChangeRequestItemDb,
  StoredStructure
} from '../../domain/changeRequests/db/changeRequestsDatabase';
import type { EntityDb } from '../../domain/entities/db/entitiesDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-01-02T12:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`change requests (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    const entity = async () => {
      const entityTypeId = randomUUID();
      const familyId = randomUUID();
      await db.entities.createEntityType({
        id: entityTypeId,
        workspace_id: 'default',
        code: `type_${entityTypeId.slice(0, 8)}`,
        label: 'Product',
        plugin: null,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      await db.entities.createFamily({
        id: familyId,
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      const created: EntityDb = {
        id: randomUUID(),
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: now,
        updated_at: now
      };
      await db.entities.createEntity(created);
      return created.id;
    };

    const user = async (username: string) =>
      (
        await db.auth.createUser({
          id: randomUUID(),
          username,
          email: null,
          display_name: username,
          auth_provider: 'local',
          password_hash: 'x',
          is_active: true,
          is_admin: false,
          created_at: now,
          updated_at: now
        })
      ).id;

    const request = (
      entityId: string,
      author: string | null,
      overrides: Partial<ChangeRequestDb> = {}
    ): ChangeRequestDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      entity_id: entityId,
      title: 'New name',
      status: 'draft',
      author,
      submitted_at: null,
      decided_by: null,
      decision_token: null,
      decided_at: null,
      decision_comment: null,
      job_run_id: null,
      rule_code: null,
      created_at: now,
      updated_at: now,
      ...overrides
    });

    const item = (
      requestId: string,
      overrides: Partial<ChangeRequestItemDb> = {}
    ): ChangeRequestItemDb => ({
      request_id: requestId,
      attribute_id: 'a1',
      locale: 'en',
      catalog: '',
      channel: '',
      value: { text: 'New' },
      base_value: null,
      source: 'ui',
      raw_ref: null,
      inputs_hash: null,
      ...overrides
    });

    it('keeps what a rule proposed apart, with one that waits for each record', async () => {
      const entityId = await entity();
      const pending = { status: 'pending', submitted_at: now, rule_code: 'title' } as const;
      const first = request(entityId, null, pending);
      const items = [item(first.id, { source: 'rule:title', inputs_hash: 'abc' })];
      await db.changeRequests.insertRequest(first, items);
      const byHand = request(entityId, null, { status: 'pending' });
      await db.changeRequests.insertRequest(byHand, [item(byHand.id)]);

      expect(await db.changeRequests.getRequest('default', first.id)).toEqual(first);
      expect(await db.changeRequests.listItems(first.id)).toEqual(items);
      const ids = async (filter: { rule_code?: string; without_run?: boolean }) =>
        (await db.changeRequests.listRequests('default', { viewer: '', ...filter })).map(r => r.id);
      expect(await ids({ rule_code: 'title' })).toEqual([first.id]);
      expect(await ids({ without_run: true })).toEqual([byHand.id]);

      const second = request(entityId, null, pending);
      await expect(db.changeRequests.insertRequest(second, [])).rejects.toMatchObject({
        code: 'unique'
      });
      await db.changeRequests.updateRequest({ ...first, status: 'withdrawn' }, 'pending');
      await db.changeRequests.insertRequest(second, []);
    });

    it('stores a request with its items and reads them back', async () => {
      const entityId = await entity();
      const author = await user('ann');
      const saved = request(entityId, author);
      await db.changeRequests.insertRequest(saved, [
        item(saved.id),
        item(saved.id, { attribute_id: 'a2', locale: '', value: null, base_value: 'Old' })
      ]);

      expect(await db.changeRequests.getRequest('default', saved.id)).toEqual(saved);
      expect(await db.changeRequests.getRequest('other', saved.id)).toBeNull();
      expect(await db.changeRequests.listItems(saved.id)).toEqual([
        item(saved.id),
        item(saved.id, { attribute_id: 'a2', locale: '', value: null, base_value: 'Old' })
      ]);
    });

    it('stores structural proposals and counts them for every affected record', async () => {
      const entityId = await entity();
      const other = await entity();
      const author = await user('ann');
      const saved = request(entityId, author, { status: 'pending' });
      await db.changeRequests.insertRequest(saved, []);
      const structure: StoredStructure = {
        changes: [
          {
            kind: 'relation.create',
            entity_id: entityId,
            source_id: entityId,
            target_id: other,
            relation_id: randomUUID(),
            type_code: 'accessory',
            data: {},
            sort_order: 0
          }
        ],
        diffs: [],
        entities: [entityId, other]
      };
      expect(await db.changeRequests.getStructure(saved.id)).toBeNull();
      await db.changeRequests.setStructure(saved.id, structure);
      expect(await db.changeRequests.getStructure(saved.id)).toEqual(structure);
      const scope = { catalog: '', channel: '' };
      expect(await db.changeRequests.countPending('default', [other], scope, [''])).toBe(1);
      expect(await db.changeRequests.countPending('default', [entityId, other], scope, [''])).toBe(
        1
      );
      await db.changeRequests.setStructure(saved.id, null);
      expect(await db.changeRequests.countPending('default', [other], scope, [''])).toBe(0);
      await db.changeRequests.setStructure(saved.id, structure);
      await db.entities.deleteEntity('default', entityId);
      expect(await db.changeRequests.getStructure(saved.id)).toBeNull();
    });

    it('updates the request and replaces its items', async () => {
      const entityId = await entity();
      const author = await user('ann');
      const approver = await user('bo');
      const saved = request(entityId, author);
      await db.changeRequests.insertRequest(saved, [item(saved.id)]);

      const decided: ChangeRequestDb = {
        ...saved,
        title: 'Renamed',
        status: 'approved',
        submitted_at: now,
        decided_by: approver,
        decision_token: 'approval-token',
        decided_at: later,
        decision_comment: 'Approved',
        updated_at: later
      };
      expect(await db.changeRequests.updateRequest(decided, 'draft')).toBe(true);
      expect(await db.changeRequests.updateRequest(saved, 'draft')).toBe(false);
      await db.changeRequests.replaceItems(saved.id, [item(saved.id, { attribute_id: 'a9' })]);

      expect(await db.changeRequests.getRequest('default', saved.id)).toEqual(decided);
      expect((await db.changeRequests.listItems(saved.id)).map(row => row.attribute_id)).toEqual([
        'a9'
      ]);
    });

    it('lists the newest first, filtered, and shows drafts to their author only', async () => {
      const entityId = await entity();
      const ann = await user('ann');
      const bo = await user('bo');
      const draft = request(entityId, ann);
      const pending = request(entityId, bo, { status: 'pending', updated_at: later });
      for (const saved of [draft, pending]) await db.changeRequests.insertRequest(saved, []);

      const ids = async (filter: Partial<Parameters<typeof db.changeRequests.listRequests>[1]>) =>
        (await db.changeRequests.listRequests('default', { viewer: ann, ...filter })).map(
          row => row.id
        );
      expect(await ids({})).toEqual([pending.id, draft.id]);
      expect(await ids({ viewer: bo })).toEqual([pending.id]);
      expect(await ids({ status: 'draft' })).toEqual([draft.id]);
      expect(await ids({ author: bo })).toEqual([pending.id]);
      expect(await ids({ entity_id: randomUUID() })).toEqual([]);
    });

    it('keeps the run and the source of proposed values, and finds them by run', async () => {
      const entityId = await entity();
      const ann = await user('ann');
      const own = request(entityId, ann, { status: 'pending' });
      const ofRun = request(entityId, ann, { status: 'pending', job_run_id: 'run-1' });
      const proposed = item(ofRun.id, {
        source: 'import:erp',
        raw_ref: "erp.csv, row 2, column 'A'"
      });
      await db.changeRequests.insertRequest(own, [item(own.id)]);
      await db.changeRequests.insertRequest(ofRun, [proposed]);

      expect(await db.changeRequests.getRequest('default', ofRun.id)).toEqual(ofRun);
      const ids = async (filter: Partial<Parameters<typeof db.changeRequests.listRequests>[1]>) =>
        (await db.changeRequests.listRequests('default', { viewer: ann, ...filter })).map(
          row => row.id
        );
      expect(await ids({ job_run_id: 'run-1' })).toEqual([ofRun.id]);
      expect(await ids({ job_run_id: 'run-2' })).toEqual([]);
      expect(await ids({ without_run: true })).toEqual([own.id]);

      const items = await db.changeRequests.listItemsOf([own.id, ofRun.id]);
      expect(items).toHaveLength(2);
      expect(items).toContainEqual(proposed);
      expect(await db.changeRequests.listItemsOf([])).toEqual([]);

      await db.changeRequests.setStructure(own.id, { changes: [], diffs: [], entities: [] });
      expect(await db.changeRequests.listStructured([own.id, ofRun.id])).toEqual([own.id]);
    });

    it('is removed with its record', async () => {
      const entityId = await entity();
      const author = await user('ann');
      const saved = request(entityId, author);
      await db.changeRequests.insertRequest(saved, [item(saved.id)]);

      await db.entities.deleteEntity('default', entityId);
      expect(await db.changeRequests.getRequest('default', saved.id)).toBeNull();
      expect(await db.changeRequests.listItems(saved.id)).toEqual([]);
    });
  });
}

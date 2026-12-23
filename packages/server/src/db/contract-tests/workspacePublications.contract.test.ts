import { randomUUID } from 'node:crypto';
import { MODEL_FORMAT, MODEL_VERSION } from '@hyllahq/api-types/modelTransferContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  PublicationAssetDb,
  PublicationItemDb,
  ReceivedAssetDb,
  ReceivedRecordDb,
  WorkspacePublicationDb
} from '../../domain/workspacePublications/db/workspacePublicationsDatabase';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-01-02T12:00:00.000Z');

const publication = (overrides: Partial<WorkspacePublicationDb> = {}): WorkspacePublicationDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  target_workspace_id: 'shop',
  name: 'Franchise',
  selections: [{ entity_type_id: 't1', ids: ['a', 'b'] }],
  excluded_ids: ['b'],
  withdraw_unmatched: true,
  status: 'offered',
  auto_apply: false,
  created_by: 'u1',
  accepted_by: null,
  mappings: { category_trees: [], channels: [], catalogs: [] },
  created_at: now,
  updated_at: now,
  ...overrides
});

const item = (
  ordinal: number,
  role: PublicationItemDb['role'] = 'selected'
): PublicationItemDb => ({
  ordinal,
  source_id: `r${ordinal}`,
  role,
  hash: `h${ordinal}`,
  data: {
    entity_type: 'product',
    family: 'default',
    variant_definition: null,
    parent: null,
    axis_values: {},
    values: [{ attribute: 'name', locale: 'en', value: 'Shirt' }],
    identifiers: [{ system: 'gtin', id: '1' }]
  }
});

const received = (overrides: Partial<ReceivedRecordDb> = {}): ReceivedRecordDb => ({
  workspace_id: 'default',
  source_workspace_id: 'hq',
  source_id: 'r1',
  entity_id: 'e1',
  role: 'selected',
  hash: null,
  withdrawn_at: null,
  status_before: null,
  detached: false,
  received_family_id: 'family',
  received_parent_id: null,
  links: null,
  relations: null,
  placements: null,
  ...overrides
});

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof DatabaseError ? error.code : error;
  }
  return null;
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`workspace publications (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    const addVersion = (id: string, number: number) =>
      db.workspacePublications.createVersion({
        publication_id: id,
        number,
        created_by: 'u1',
        token_id: null,
        created_at: now,
        capture_run_id: `capture-${number}`
      });

    it('stores, changes and deletes publications, one for each pair', async () => {
      const row = publication();
      await db.workspacePublications.createPublication(row);
      expect(await db.workspacePublications.getPublication(row.id)).toEqual(row);
      expect(await db.workspacePublications.listBySource('default')).toEqual([row]);
      expect(await db.workspacePublications.listByTarget('shop')).toEqual([row]);
      expect(await db.workspacePublications.listByTarget('default')).toEqual([]);
      expect(await codeOf(db.workspacePublications.createPublication(publication()))).toBe(
        'unique'
      );
      expect(
        await codeOf(
          db.workspacePublications.createPublication(
            publication({ target_workspace_id: 'default' })
          )
        )
      ).toBe('check');

      const changed = {
        ...row,
        name: 'Shops',
        selections: [],
        excluded_ids: [],
        withdraw_unmatched: false,
        status: 'active' as const,
        auto_apply: true,
        accepted_by: 'u2',
        mappings: {
          category_trees: [{ source: 'nav', target: 'ours', known_categories: ['tops'] }],
          channels: [{ source: 'web', target: 'online' }],
          catalogs: []
        },
        updated_at: later
      };
      expect(await db.workspacePublications.updatePublication(changed)).toBe(true);
      expect(
        await db.core.transaction(tx => tx.workspacePublications.getPublicationForUpdate(row.id))
      ).toEqual(changed);

      await addVersion(row.id, 1);
      expect(await db.workspacePublications.deletePublication(row.id)).toBe(true);
      expect(await db.workspacePublications.deletePublication(row.id)).toBe(false);
      expect(await db.workspacePublications.listVersions(row.id, 10)).toEqual([]);
    });

    it('completes a version once and keeps its records in order', async () => {
      const { id } = publication();
      await db.workspacePublications.createPublication(publication({ id }));
      await addVersion(id, 1);
      await addVersion(id, 2);
      expect(await codeOf(addVersion(id, 2))).toBe('unique');
      expect(await db.workspacePublications.capturedVersion(id)).toBeNull();
      expect(await db.workspacePublications.getModel(id, 1)).toBeNull();

      const model = { format: MODEL_FORMAT, version: MODEL_VERSION } as const;
      const capture = {
        captured_at: later,
        model,
        notes: ['One left out'],
        selected_records: 2,
        referenced_records: 1,
        asset_count: 1,
        offer: {
          category_trees: [],
          channels: [{ code: 'web', label: 'Web' }],
          catalogs: []
        },
        kept_ids: ['r9']
      };
      expect(await db.workspacePublications.getKeptIds(id, 1)).toEqual([]);
      expect(await db.workspacePublications.getOffer(id, 1)).toBeNull();
      expect(await db.workspacePublications.completeCapture(id, 1, capture)).toBe(true);
      expect(await db.workspacePublications.completeCapture(id, 1, capture)).toBe(false);
      await db.workspacePublications.insertItems(id, 1, [item(2, 'dependency'), item(0), item(1)]);
      await db.workspacePublications.insertItems(id, 2, [item(0)]);
      await db.workspacePublications.insertItems(id, 2, []);

      expect(await db.workspacePublications.getModel(id, 1)).toEqual(model);
      expect(await db.workspacePublications.getOffer(id, 1)).toEqual(capture.offer);
      expect(await db.workspacePublications.getKeptIds(id, 1)).toEqual(['r9']);
      expect(await db.workspacePublications.getKeptIds(id, 2)).toEqual([]);
      expect(await db.workspacePublications.capturedVersion(id)).toBe(1);
      expect(await db.workspacePublications.getVersion(id, 1)).toMatchObject({
        captured_at: later,
        notes: ['One left out'],
        selected_records: 2,
        asset_count: 1,
        capture_status: null,
        applied_at: null
      });
      expect((await db.workspacePublications.listVersions(id, 1)).map(one => one.number)).toEqual([
        2
      ]);
      expect(await db.workspacePublications.listItems(id, 1, -1, 2)).toEqual([item(0), item(1)]);
      expect(await db.workspacePublications.listItems(id, 1, 1, 2)).toEqual([
        item(2, 'dependency')
      ]);
      expect(await db.workspacePublications.listItemIds(id, 1)).toEqual([
        { source_id: 'r0', role: 'selected', hash: 'h0' },
        { source_id: 'r1', role: 'selected', hash: 'h1' },
        { source_id: 'r2', role: 'dependency', hash: 'h2' }
      ]);

      const asset = (ordinal: number): PublicationAssetDb => ({
        ordinal,
        source_id: `a${ordinal}`,
        data: {
          name: 'front.jpg',
          kind: 'image',
          content_type: 'image/jpeg',
          size: 3,
          sha256: 'abc',
          file_key: 'key',
          width: 1,
          height: 1,
          duration_ms: null,
          has_thumbnail: true,
          phash: null,
          source: 'uploaded',
          tags: ['front'],
          licence: 'owned',
          licence_holder: null,
          licence_note: null,
          expires_at: null,
          locale_files: []
        }
      });
      await db.workspacePublications.insertAssets(id, 1, [asset(1), asset(0)]);
      await db.workspacePublications.insertAssets(id, 2, [asset(0)]);
      await db.workspacePublications.insertAssets(id, 2, []);
      expect(await db.workspacePublications.listAssets(id, 1, -1, 1)).toEqual([asset(0)]);
      expect(await db.workspacePublications.listAssets(id, 1, 0, 5)).toEqual([asset(1)]);

      expect(await db.workspacePublications.requestedVersion(id)).toBeNull();
      await db.workspacePublications.setApplyRun(id, 2, { run_id: 'apply', token_id: 'token' });
      await db.workspacePublications.markApplied(id, 2, later);
      await db.workspacePublications.deleteItemsBefore(id, 2);
      expect(await db.workspacePublications.requestedVersion(id)).toBe(2);
      expect(await db.workspacePublications.appliedVersion(id)).toBe(2);
      expect(await db.workspacePublications.listItemIds(id, 1)).toEqual([]);
      expect(await db.workspacePublications.listItemIds(id, 2)).toHaveLength(1);
      expect(await db.workspacePublications.listAssets(id, 1, -1, 5)).toEqual([]);
      expect(await db.workspacePublications.listAssets(id, 2, -1, 5)).toEqual([asset(0)]);
      expect(await db.workspacePublications.getVersion(id, 2)).toMatchObject({
        apply_run_id: 'apply',
        apply_token_id: 'token',
        applied_at: later
      });
    });

    it('remembers what each received asset became, also when assets are merged', async () => {
      const row: ReceivedAssetDb = {
        workspace_id: 'default',
        source_workspace_id: 'hq',
        source_id: 'a1',
        asset_id: 'local',
        state: {
          sha256: 'abc',
          name: 'front.jpg',
          tags: [],
          licence: 'unknown',
          licence_holder: null,
          licence_note: null,
          expires_at: null,
          locale_files: { 'version|sv': 'def' }
        },
        detached: false
      };
      await db.workspacePublications.putReceivedAsset(row);
      const changed = { ...row, state: { ...row.state, name: 'back.jpg' } };
      await db.workspacePublications.putReceivedAsset(changed);
      expect(await db.workspacePublications.getReceivedAsset('default', 'hq', 'a1')).toEqual(
        changed
      );
      expect(await db.workspacePublications.getReceivedAsset('default', 'hq', 'a9')).toBeNull();

      await db.workspacePublications.moveReceivedAsset('default', 'local', 'other');
      expect(await db.workspacePublications.getReceivedAsset('default', 'hq', 'a1')).toEqual({
        ...changed,
        asset_id: 'other',
        detached: true
      });
    });

    it('remembers what each received record became, also when records are merged', async () => {
      const first = received();
      const second = received({ source_id: 'r2', entity_id: 'e2' });
      const other = received({ source_workspace_id: 'other', entity_id: 'e2' });
      for (const row of [first, second, other]) await db.workspacePublications.putReceived(row);
      const changed = received({
        hash: 'h',
        received_parent_id: 'parent',
        withdrawn_at: later,
        status_before: 'active',
        role: 'dependency',
        links: {
          links: [{ asset: 'a1', role: 'main', alt: { en: 'Front' } }],
          hidden: [{ record: 'r0', asset: 'a2', role: 'gallery' }]
        },
        relations: [
          { id: 'x', type: 'goes_with', target: 'r2', data: {}, sort_order: 0, local_id: 'y' }
        ],
        placements: [{ tree: 'nav', category: 'tops', local_id: 'c1' }]
      });
      await db.workspacePublications.putReceived(changed);
      expect(await db.workspacePublications.getReceived('default', 'hq', 'r1')).toEqual(changed);
      expect(await db.workspacePublications.getReceived('default', 'hq', 'r9')).toBeNull();
      expect(await db.workspacePublications.listReceived('default', 'hq')).toEqual([
        changed,
        second
      ]);

      await db.workspacePublications.clearReceivedHashes('default', 'hq');
      expect(await db.workspacePublications.getReceived('default', 'hq', 'r1')).toEqual({
        ...changed,
        hash: null
      });

      await db.workspacePublications.moveReceived('default', 'e2', 'e1');
      expect(await db.workspacePublications.getReceived('default', 'hq', 'r2')).toEqual({
        ...second,
        received_family_id: null,
        received_parent_id: null,
        entity_id: 'e1',
        detached: true
      });
      // Nothing else of that workspace updates the record, so this still does
      expect(await db.workspacePublications.getReceived('default', 'other', 'r1')).toEqual({
        ...other,
        received_family_id: null,
        received_parent_id: null,
        entity_id: 'e1'
      });
    });
  });
}

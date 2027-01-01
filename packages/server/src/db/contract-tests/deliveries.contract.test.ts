import { publicationOptionFields } from '@hyllahq/api-types/releasesContract';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  DeliveryRunDb,
  DeliveryTargetDb
} from '../../domain/deliveries/db/deliveriesDatabase';
import type {
  PublicationUpdate,
  ResolvedCriteria
} from '../../domain/releases/db/releasesDatabase';
import { saveRelease } from '../../domain/releases/releaseStore';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-01-01T13:00:00.000Z');

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof DatabaseError ? error.code : error;
  }
  return null;
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`deliveries (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let userId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      userId = randomUUID();
      await db.auth.createUser({
        id: userId,
        username: `user_${userId.slice(0, 8)}`,
        email: null,
        display_name: 'User',
        auth_provider: 'local',
        password_hash: null,
        is_active: true,
        is_admin: false,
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
    });

    afterEach(() => dispose());

    const newTarget = (overrides: Partial<DeliveryTargetDb> = {}): DeliveryTargetDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      channel_code: 'web',
      name: 'Shop',
      method: 'http',
      format: 'json',
      locale: '',
      follows: null,
      send: 'everything',
      config: { url: 'https://example.com/hook' },
      validation_rules: [],
      output_template: null,
      assets: 'none',
      assets_folder: 'assets',
      gdsn: null,
      amazon: null,
      merchant: null,
      fast_path: null,
      renamed_fields: null,
      secret_encrypted: 'encrypted',
      enabled: true,
      owner_user_id: userId,
      reach: [{ capabilities: ['data.view'] }],
      created_at: now,
      updated_at: now,
      ...overrides
    });

    const newRun = (target: DeliveryTargetDb, overrides: Partial<DeliveryRunDb> = {}) => ({
      id: randomUUID(),
      target_id: target.id,
      release_id: null,
      job_run_id: null,
      trigger_kind: 'manual' as const,
      delist: false,
      fast_path: false,
      assets_only: false,
      assets_uploaded: 0,
      assets_bytes: 0,
      assets_skipped: 0,
      assets_failed: 0,
      history_sequence: null,
      status: 'queued' as const,
      reason: null,
      live_run_id: null,
      content_hash: null,
      content: null,
      records: 0,
      removed_records: 0,
      rejected_records: 0,
      validation_reach: null,
      bytes: 0,
      file_id: null,
      written_path: null,
      error: null,
      created_at: now,
      started_at: null,
      finished_at: null,
      ...overrides
    });

    it.each(['google_xml', 'openai_jsonl'] as const)(
      'stores a target of a %s feed',
      async format => {
        const target = newTarget({ format });
        await db.deliveries.createTarget(target);
        expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ format });
      }
    );

    it('stores, replaces and clears an output template', async () => {
      const output_template = [{ name: 'sku', source: { type: 'entity_id' as const } }];
      const target = newTarget({ output_template });
      await db.deliveries.createTarget(target);
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ output_template });
      await db.deliveries.updateTarget({ ...target, output_template: null });
      expect((await db.deliveries.getTargetById(target.id))?.output_template).toBeNull();
    });

    it('stores what is sent of assets', async () => {
      const target = newTarget({ assets: 'links' });
      await db.deliveries.createTarget(target);
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ assets: 'links' });
      await db.deliveries.updateTarget({ ...target, assets: 'files', assets_folder: 'img/web' });
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({
        assets: 'files',
        assets_folder: 'img/web'
      });
    });

    it('tells whether targets are uploaded files', async () => {
      await db.deliveries.createTarget(newTarget({ assets: 'links' }));
      expect(await db.deliveries.uploadsAssets('default')).toBe(false);
      await db.deliveries.createTarget(newTarget({ name: 'Files', assets: 'files' }));
      expect(await db.deliveries.uploadsAssets('default')).toBe(true);
      expect(await db.deliveries.uploadsAssets('default', 'web')).toBe(true);
      expect(await db.deliveries.uploadsAssets('default', 'print')).toBe(false);
      expect(await db.deliveries.uploadsAssets('other')).toBe(false);
    });

    it('keeps which files of assets a target has, by place', async () => {
      const target = newTarget({ assets: 'files' });
      await db.deliveries.createTarget(target);
      const file = {
        target_id: target.id,
        path: 'assets/a.jpg',
        place: 'here',
        size: 5_000_000_000,
        run_id: 'run',
        uploaded_at: now
      };
      const other = { ...file, path: 'assets/b.jpg', place: 'there' };
      await db.deliveries.saveAssetFiles([file, other]);
      expect(await db.deliveries.listAssetFiles(target.id, 'here')).toEqual([file]);
      const moved = { ...other, place: 'here', run_id: 'next', uploaded_at: later };
      await db.deliveries.saveAssetFiles([moved]);
      expect(await db.deliveries.listAssetFiles(target.id, 'here')).toEqual([file, moved]);
      expect(await db.deliveries.listAssetFiles(target.id, 'there')).toEqual([]);
      await db.deliveries.deleteAssetFiles(target.id);
      expect(await db.deliveries.listAssetFiles(target.id, 'here')).toEqual([]);

      await db.deliveries.saveAssetFiles([file]);
      await db.deliveries.deleteTarget(target.workspace_id, target.channel_code, target.id);
      expect(await db.deliveries.listAssetFiles(target.id, 'here')).toEqual([]);
    });

    it('counts the files of assets of a run, and leaves one that sends no data out', async () => {
      const target = newTarget();
      await db.deliveries.createTarget(target);
      const sent = newRun(target, { status: 'succeeded', finished_at: now });
      await db.deliveries.createRun(sent);
      const files = newRun(target, { assets_only: true, created_at: later });
      await db.deliveries.createRun(files);
      const counted = {
        ...files,
        status: 'succeeded' as const,
        finished_at: later,
        assets_uploaded: 3,
        assets_bytes: 5_000_000_000,
        assets_skipped: 2,
        assets_failed: 1
      };
      await db.deliveries.updateRun(counted);
      expect(await db.deliveries.getRun(target.id, files.id)).toEqual(counted);
      expect((await db.deliveries.comparableRun(target.id, 'none'))?.id).toBe(sent.id);
      expect((await db.deliveries.latestRunByChannel('default'))[0]?.run.id).toBe(sent.id);
      await db.deliveries.updateRun({ ...counted, reason: 'paused' });
      expect(await db.deliveries.heldRuns('default', 'web')).toEqual([]);
    });

    it('stores target rules and replaces a paginated rejection report', async () => {
      const validation_rules = [{ field: 'title', required: true }];
      const target = newTarget({ validation_rules });
      await db.deliveries.createTarget(target);
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ validation_rules });
      await db.deliveries.updateTarget({ ...target, validation_rules: [] });
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ validation_rules: [] });

      const run = newRun(target);
      await db.deliveries.createRun(run);
      const failures = ['one', 'two'].map(entity_id => ({
        entity_id,
        field: 'title',
        reason: { code: 'required' as const }
      }));
      await db.core.transaction(async tx => {
        await tx.deliveries.replaceRejections(run.id, failures);
        await tx.deliveries.updateRun({
          ...run,
          rejected_records: 2,
          validation_reach: target.reach
        });
      });
      expect(await db.deliveries.getRun(target.id, run.id)).toMatchObject({
        rejected_records: 2,
        validation_reach: target.reach
      });
      expect(await db.deliveries.listRejections(run.id, 1, 1)).toEqual(failures.slice(1));
      await db.core.transaction(tx =>
        tx.deliveries.replaceRejections(run.id, failures.slice(0, 1))
      );
      expect(await db.deliveries.listRejections(run.id, 10, 0)).toEqual(failures.slice(0, 1));
      await db.deliveries.deleteTarget(target.workspace_id, target.channel_code, target.id);
      expect(await db.deliveries.listRejections(run.id, 10, 0)).toEqual([]);
    });

    it('tracks a publication revision and its due time independently of job retention', async () => {
      const id = randomUUID();
      const releaseId = randomUUID();
      await db.releases.createRelease({
        id: releaseId,
        workspace_id: 'default',
        name: 'Planned release',
        created_at: now,
        created_by: userId,
        token_id: null,
        selection: { entity_type_id: 'product', ids: ['one'] }
      });
      await db.releases.addPart('default', releaseId, { id, channel_code: 'web', locale: '' });
      const update = (
        revision: number,
        {
          due,
          selection,
          ...change
        }: PublicationUpdate & Parameters<DatabaseAdapter['releases']['updateRelease']>[3]
      ) =>
        db.core.transaction(tx =>
          saveRelease(
            tx,
            { id: releaseId, workspace_id: 'default', revision },
            { due, selection, parts: [{ id, update: change }] }
          )
        );
      const data = {
        state: 'checking' as const,
        entity_type_id: 'product',
        options: publicationOptionFields.parse({ timing: { mode: 'now' }, targets: ['target'] }),
        targets: [],
        issues: [],
        product_ids: [],
        fingerprint: null,
        approval_role: null,
        approval_label: null,
        approved_by: null,
        approved_name: null,
        approved_at: null,
        previous_release_id: null,
        pending_reviews: 0,
        error: null
      };
      expect(await update(0, { data, due: later })).toBe(true);
      expect(await update(0, { data, due: now })).toBe(false);
      expect(await db.releases.unsentPublications('default', 'web')).toEqual([]);
      const criteria: ResolvedCriteria = {
        record_filter: { match: 'all', conditions: [] },
        view_name: 'Mine',
        matched: 2,
        ineligible: 1,
        not_ready: 0
      };
      expect(await db.releases.dueReleases(now, 10)).toEqual([]);
      expect(await db.releases.dueReleases(later, 10)).toEqual([
        { workspace_id: 'default', id: releaseId }
      ]);
      const capture = {
        captured_at: later,
        selected_products: 1,
        excluded_products: 0,
        records: 1,
        snapshot: '[]',
        versions: [
          { entity_id: 'one', sequence: 3 },
          { entity_id: 'two', sequence: null }
        ]
      };
      expect(await update(0, { data, due: null, capture })).toBe(false);
      expect(await db.releases.listRecords(id)).toEqual([]);
      expect(
        await update(1, {
          data,
          due: null,
          capture,
          criteria
        })
      ).toBe(true);
      // An update that resolves nothing keeps what is stored
      const scheduled = { ...data, state: 'scheduled' as const };
      await update(2, { data: scheduled, due: null });
      expect(await db.releases.unsentPublications('default', 'web')).toEqual([
        { id, release_id: releaseId, name: expect.any(String), targets: ['target'] }
      ]);
      expect(await db.releases.unsentPublications('default', 'print')).toEqual([]);
      expect(await db.releases.getCriteria('default', 'web', id)).toMatchObject({
        resolved: criteria
      });
      // Other records make what was resolved before say nothing
      const selection = { entity_type_id: 'product', ids: ['two'] };
      await update(3, { data, due: null, selection });
      expect(await db.releases.getCriteria('default', 'web', id)).toMatchObject({
        selection,
        resolved: null
      });
      expect(
        await db.releases.list('default', 'web', { ready: true, offset: 0, limit: 10 })
      ).toEqual([]);
      expect(await db.releases.dueReleases(later, 10)).toEqual([]);
      expect(await db.releases.previousPublished('default', 'web', '', 'next')).toBeNull();
      expect(await db.releases.listRecords(id)).toEqual(capture.versions);
      expect(await db.releases.releasesOf('default', ['one'])).toEqual([]);
      expect(await db.releases.waitingSnapshots('default', 'web')).toEqual(['[]']);
      // It is captured again when it is next confirmed
      await update(4, { data, due: null, reset: true });
      expect(await db.releases.getSummary('default', 'web', id)).toMatchObject({
        captured_at: null,
        records: null
      });
      expect(await db.releases.listRecords(id)).toEqual([]);
      expect(await db.releases.waitingSnapshots('default', 'web')).toEqual([]);
      await update(5, { data, due: null, capture });
      await db.releases.markPublished(id, later);
      expect(await db.releases.releasesOf('default', ['one', 'other'])).toEqual([
        {
          release_id: id,
          entity_id: 'one',
          sequence: 3,
          name: 'Planned release',
          channel_code: 'web',
          locale: '',
          published_at: later,
          rollback_source_id: null
        }
      ]);
      expect(await db.releases.previousPublished('default', 'web', '', 'next')).toBe(id);
      expect(await db.releases.getPolicy('default')).toBeNull();
      await db.releases.setPolicy('default', { role_id: 'approver', above_products: 10 });
      expect(await db.releases.getPolicy('default')).toEqual({
        role_id: 'approver',
        above_products: 10
      });
      await db.releases.setPolicy('default', null);
      expect(await db.releases.getPolicy('default')).toBeNull();
    });

    it('keeps a completed release immutable after its job expires', async () => {
      const jobId = randomUUID();
      await db.jobs.createRun({
        id: jobId,
        schedule_id: null,
        job_type: 'release.capture',
        payload: {},
        priority: 1,
        planned_at: now,
        created_at: now,
        max_attempts: 1,
        dedupe_key: null
      });
      const id = randomUUID();
      const releaseId = randomUUID();
      await db.releases.createRelease({
        id: releaseId,
        workspace_id: 'default',
        name: 'Release',
        created_at: now,
        created_by: userId,
        token_id: null,
        selection: { entity_type_id: 'product', ids: ['one'] }
      });
      await db.releases.addPart('default', releaseId, {
        id,
        channel_code: 'web',
        locale: '',
        job_run_id: jobId
      });
      expect(await db.releases.getRequest('default', id)).toMatchObject({
        selection: { ids: ['one'] }
      });
      expect(await db.releases.getCriteria('default', 'web', id)).toEqual({
        selection: { entity_type_id: 'product', ids: ['one'] },
        created_by: userId,
        resolved: null
      });
      const ready = { ready: true, limit: 10, offset: 0 };
      expect(await db.releases.list('default', 'web', ready)).toEqual([]);
      const capture = {
        captured_at: later,
        selected_products: 1,
        excluded_products: 0,
        records: 1,
        snapshot: '[{"entity_id":"one","level":0,"values":{"name":"original"}}]'
      };
      expect(await db.releases.complete('default', id, jobId, capture)).toBe(true);
      expect(await db.releases.complete('default', id, jobId, { ...capture, snapshot: '[]' })).toBe(
        false
      );
      expect(await db.releases.list('default', 'web', ready)).toMatchObject([{ id, records: 1 }]);
      const target = newTarget();
      await db.deliveries.createTarget(target);
      const run = newRun(target, { release_id: id, status: 'succeeded' });
      await db.deliveries.createRun(run);
      const receipt = {
        release_id: id,
        target_id: target.id,
        run_id: run.id,
        finished_at: now.toISOString(),
        epoch: 'start',
        destination: 'file',
        rows: [
          {
            product_id: 'one',
            before: null,
            after: { entity_id: 'one', level: 0, values: { name: 'original' } }
          }
        ]
      };
      await db.releases.storeReceipt(receipt);
      await db.jobs.requestCancel(jobId, now);
      await db.jobs.deleteFinishedRunsBefore(later);
      expect(await db.releases.getRequest('default', id)).toBeNull();
      expect(await db.releases.readSnapshot('default', 'web', '', id)).toBe(capture.snapshot);
      expect(await db.releases.readSnapshot('default', 'web', 'en', id)).toBeNull();

      await db.deliveries.deleteRunsBefore(later);
      expect(await db.deliveries.listRuns(target.id, 10)).toEqual([]);
      expect(await db.releases.getEntityType('default', id)).toBe('product');
      expect(await db.releases.listReceipts(id)).toEqual([receipt]);
      expect(await db.releases.sentTargets(id)).toEqual([target.id]);
      await db.locales.deleteChannel('default', 'web');
      expect(await db.releases.getSummary('default', 'web', id)).toBeNull();
      expect(await db.deliveries.listRuns(target.id, 10)).toEqual([]);
    });

    it('stores a target of the local method', async () => {
      const target = newTarget({
        method: 'local',
        config: { path: 'shop' },
        secret_encrypted: null
      });
      await db.deliveries.createTarget(target);
      expect(await db.deliveries.getTargetById(target.id)).toEqual(target);
    });

    it('stores the settings of a merchant target', async () => {
      const merchant = {
        merchant_id: '42',
        data_source: 'accounts/42/dataSources/7',
        content_language: 'sv',
        feed_label: 'SE'
      };
      const target = newTarget({ method: 'google_merchant', format: 'google_merchant', merchant });
      await db.deliveries.createTarget(target);
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ merchant });

      const changed = { ...merchant, feed_label: 'NO' };
      await db.deliveries.updateTarget({ ...target, merchant: changed });
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ merchant: changed });
      expect((await db.deliveries.getTargetById(newTarget().id))?.merchant ?? null).toBeNull();
    });

    it('stores what an amazon target listed, and its schemas, until the target goes', async () => {
      const amazon = {
        marketplace_id: 'A1PA6795UKMFR9',
        seller_id: 'SELLER1',
        client_id: 'client',
        sku_field: null,
        price_field: 'price',
        stock_field: null,
        product_types: []
      };
      const target = newTarget({ method: 'amazon', format: 'amazon_listings', amazon });
      await db.deliveries.createTarget(target);
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ amazon });

      const item = {
        target_id: target.id,
        entity_id: randomUUID(),
        workspace_id: 'default',
        sku: 'SKU-1',
        parent_sku: null,
        product_type: 'LUGGAGE',
        asin: null,
        content_hash: 'a',
        offer_hash: 'b',
        status: 'accepted' as const,
        issues: [],
        rejection_ids: [],
        run_id: null,
        sent_at: now,
        checked_at: null
      };
      await db.deliveries.saveAmazonItem(item);
      const checked = {
        ...item,
        status: 'live' as const,
        asin: 'B000000001',
        issues: [{ severity: 'WARNING' as const, code: '1', message: 'm', attributes: ['color'] }],
        rejection_ids: ['r'],
        run_id: 'run',
        checked_at: later
      };
      await db.deliveries.saveAmazonItem(checked);
      expect(await db.deliveries.listAmazonItems(target.id)).toEqual([checked]);
      expect(await db.deliveries.listAmazonItemsOfEntities('default', [item.entity_id])).toEqual([
        checked
      ]);

      const schema = {
        target_id: target.id,
        product_type: 'LUGGAGE',
        scope: 's',
        schema: { type: 'object' },
        fetched_at: now
      };
      await db.deliveries.saveAmazonProductType(schema);
      await db.deliveries.saveAmazonProductType({ ...schema, fetched_at: later });
      expect(await db.deliveries.getAmazonProductType(target.id, 'LUGGAGE')).toEqual({
        ...schema,
        fetched_at: later
      });

      await db.deliveries.deleteTarget('default', 'web', target.id);
      expect(await db.deliveries.listAmazonItems(target.id)).toEqual([]);
      expect(await db.deliveries.getAmazonProductType(target.id, 'LUGGAGE')).toBeNull();
    });

    it('stores what a merchant target sent, until the target goes', async () => {
      const target = newTarget({ method: 'google_merchant', format: 'google_merchant' });
      await db.deliveries.createTarget(target);
      const item = {
        target_id: target.id,
        entity_id: randomUUID(),
        workspace_id: 'default',
        offer_id: 'SKU-1',
        content_language: 'sv',
        feed_label: 'SE',
        run_id: randomUUID(),
        status: 'sent' as const,
        issues: [],
        rejection_ids: [],
        sent_at: now,
        checked_at: null
      };
      await db.deliveries.saveMerchantItem(item);
      expect(await db.deliveries.listMerchantItems(target.id)).toEqual([item]);
      const checked = {
        ...item,
        run_id: randomUUID(),
        status: 'issues' as const,
        issues: [
          {
            severity: 'DISAPPROVED' as const,
            code: 'c',
            attribute: null,
            message: 'm',
            countries: ['SE']
          }
        ],
        rejection_ids: ['r'],
        checked_at: later
      };
      await db.deliveries.saveMerchantItem(checked);
      expect(await db.deliveries.listMerchantItemsOfEntities('default', [item.entity_id])).toEqual([
        checked
      ]);
      expect(await db.deliveries.listMerchantItemsOfEntities('default', [])).toEqual([]);
      await db.deliveries.deleteTarget('default', 'web', target.id);
      expect(await db.deliveries.listMerchantItems(target.id)).toEqual([]);
    });

    it('stores what a gdsn target sent, and the answers, until the target goes', async () => {
      const gdsn = {
        information_provider_gln: '7300000000006',
        information_provider_name: 'Acme',
        data_pool_gln: '7300000000013',
        target_market: '752',
        recipient_glns: [],
        additional_locales: [],
        hierarchy: null,
        response_path: null
      };
      const target = newTarget({ format: 'gdsn_xml', gdsn });
      await db.deliveries.createTarget(target);
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ gdsn });

      const item = {
        target_id: target.id,
        entity_id: 'one',
        workspace_id: 'default',
        gtin: '07300000000006',
        data: {
          entity_id: 'one',
          gtin: '07300000000006',
          fields: {},
          texts: {},
          brick: null,
          brick_name: null,
          children: []
        },
        content_hash: 'a',
        message_id: 'm',
        transaction_id: 't',
        command: 'ADD' as const,
        status: 'sent' as const,
        accepted: false,
        rejection_ids: [],
        sent_at: now
      };
      await db.deliveries.saveGdsnItem(item);
      const accepted = {
        ...item,
        status: 'accepted' as const,
        accepted: true,
        rejection_ids: ['r'],
        sent_at: later
      };
      await db.deliveries.saveGdsnItem(accepted);
      expect(await db.deliveries.listGdsnItems(target.id)).toEqual([accepted]);
      expect(await db.deliveries.listGdsnItemsOfEntities('default', ['one', 'two'])).toEqual([
        accepted
      ]);

      const response = {
        target_id: target.id,
        entity_id: 'one',
        recipient_gln: '',
        status: 'received' as const,
        messages: [],
        received_at: now
      };
      await db.deliveries.saveGdsnResponse(response);
      const answer = {
        ...response,
        status: 'rejected' as const,
        messages: [{ code: 'E1', text: 'No' }]
      };
      await db.deliveries.saveGdsnResponse(answer);
      expect(await db.deliveries.listGdsnResponses(target.id, ['one'])).toEqual([answer]);
      await db.deliveries.deleteGdsnResponses(target.id, ['one']);
      expect(await db.deliveries.listGdsnResponses(target.id, ['one'])).toEqual([]);

      await db.deliveries.saveGdsnResponse(response);
      await db.deliveries.deleteTarget('default', 'web', target.id);
      expect(await db.deliveries.listGdsnItems(target.id)).toEqual([]);
      expect(await db.deliveries.listGdsnResponses(target.id, ['one'])).toEqual([]);
    });

    it('creates, lists, updates and deletes targets', async () => {
      const target = newTarget();
      await db.deliveries.createTarget(target);
      await db.deliveries.createTarget(newTarget({ name: 'Another', reach: null }));
      await db.deliveries.createTarget(newTarget({ channel_code: 'print' }));

      expect(await db.deliveries.getTarget('default', 'web', target.id)).toEqual(target);
      expect(await db.deliveries.getTargetById(target.id)).toEqual(target);
      expect(await db.deliveries.getTarget('default', 'print', target.id)).toBeNull();
      expect((await db.deliveries.listTargets('default', 'web')).map(item => item.name)).toEqual([
        'Another',
        'Shop'
      ]);
      const undecided = await db.deliveries.listUndecidedTargets('default');
      expect(undecided.map(item => [item.channel_code, item.name])).toEqual([
        ['print', 'Shop'],
        ['web', 'Another'],
        ['web', 'Shop']
      ]);

      const updated = {
        ...target,
        name: 'Store',
        follows: 'releases' as const,
        enabled: false,
        updated_at: later
      };
      expect(await db.deliveries.updateTarget(updated)).toBe(true);
      expect(await db.deliveries.getTarget('default', 'web', target.id)).toEqual(updated);
      expect(await db.deliveries.listUndecidedTargets('default')).toHaveLength(2);

      expect(await db.deliveries.deleteTarget('default', 'web', target.id)).toBe(true);
      expect(await db.deliveries.deleteTarget('default', 'web', target.id)).toBe(false);
      expect(await db.deliveries.getTargetById(target.id)).toBeNull();
    });

    it('keeps names unique within a channel', async () => {
      const target = newTarget();
      await db.deliveries.createTarget(target);

      expect(await codeOf(db.deliveries.createTarget(newTarget()))).toBe('unique');
      await db.deliveries.createTarget(newTarget({ channel_code: 'print' }));

      const other = newTarget({ name: 'Other' });
      await db.deliveries.createTarget(other);
      expect(await codeOf(db.deliveries.updateTarget({ ...other, name: 'Shop' }))).toBe('unique');
    });

    it('removes the targets and runs of a deleted channel', async () => {
      const target = newTarget();
      await db.deliveries.createTarget(target);
      const run = newRun(target);
      await db.deliveries.createRun(run);

      await db.locales.deleteChannel('default', 'web');

      expect(await db.deliveries.getTargetById(target.id)).toBeNull();
      expect(await db.deliveries.getRun(target.id, run.id)).toBeNull();
    });

    it('keeps runs, newest first, and follows their state', async () => {
      const target = newTarget();
      await db.deliveries.createTarget(target);
      const first = newRun(target);
      const second = newRun(target, { created_at: later, trigger_kind: 'schedule' });
      await db.deliveries.createRun(first);
      await db.deliveries.createRun(second);

      expect((await db.deliveries.listRuns(target.id, 10)).map(run => run.id)).toEqual([
        second.id,
        first.id
      ]);
      expect(await db.deliveries.listRuns(target.id, 1)).toEqual([second]);
      expect(await db.deliveries.hasActiveRun(target.id)).toBe(true);

      const finished = {
        ...first,
        status: 'succeeded' as const,
        records: 3,
        bytes: 120,
        history_sequence: 8,
        written_path: '/deliveries/web.json',
        started_at: now,
        finished_at: later
      };
      await db.deliveries.updateRun(finished);
      expect(await db.deliveries.getRun(target.id, first.id)).toEqual(finished);
      expect(await db.deliveries.getRun(randomUUID(), first.id)).toBeNull();

      await db.deliveries.updateRun({ ...second, status: 'failed', error: 'Refused' });
      expect(await db.deliveries.hasActiveRun(target.id)).toBe(false);
    });

    it('finds a run by its job run, and keeps the run when the job run is purged', async () => {
      const target = newTarget();
      await db.deliveries.createTarget(target);
      const jobRunId = randomUUID();
      await db.core.transaction(tx =>
        tx.jobs.createRun({
          id: jobRunId,
          schedule_id: null,
          job_type: 'delivery.channel',
          payload: { target_id: target.id },
          priority: 5,
          planned_at: now,
          created_at: now,
          max_attempts: 1,
          dedupe_key: null
        })
      );
      const run = newRun(target, { job_run_id: jobRunId });
      await db.deliveries.createRun(run);

      expect(await db.deliveries.getRunByJobRun(jobRunId)).toEqual(run);
      expect(await db.deliveries.getRunByJobRun(randomUUID())).toBeNull();
      expect(await codeOf(db.deliveries.createRun(newRun(target, { job_run_id: jobRunId })))).toBe(
        'unique'
      );
    });

    it('finds the latest finished run of each channel across its targets', async () => {
      const shop = newTarget();
      const feed = newTarget({ name: 'Feed' });
      const print = newTarget({ channel_code: 'print' });
      for (const target of [shop, feed, print]) await db.deliveries.createTarget(target);
      const older = newRun(shop, { status: 'succeeded', finished_at: now, records: 4 });
      const newer = newRun(feed, { status: 'failed', finished_at: later, error: 'Down' });
      const running = newRun(shop, { status: 'running', started_at: later });
      for (const run of [older, newer, running]) await db.deliveries.createRun(run);

      expect(await db.deliveries.latestRunByChannel('default')).toEqual([
        { channel_code: 'web', target_name: 'Feed', run: newer }
      ]);
      await db.deliveries.createRun(newRun(print, { status: 'succeeded', finished_at: now }));
      expect(
        (await db.deliveries.latestRunByChannel('default')).map(row => row.channel_code)
      ).toEqual(['print', 'web']);
    });

    it('leaves deliveries that were skipped out of the latest, and tells what to compare with', async () => {
      const target = newTarget();
      await db.deliveries.createTarget(target);
      const at = (hour: number) => new Date(now.getTime() + hour * 3_600_000);
      const done = (hour: number, more: Partial<DeliveryRunDb> = {}) => {
        const time = at(hour);
        return newRun(target, {
          status: 'succeeded',
          created_at: time,
          finished_at: time,
          ...more
        });
      };
      const sent = done(1, { content_hash: 'a' });
      const unchanged = done(2, { reason: 'unchanged', content_hash: 'a' });
      const nothing = done(3, { reason: 'no_matches' });
      const busy = done(4, { reason: 'in_progress' });
      const delist = done(5, { delist: true });
      const current = newRun(target, { created_at: at(6) });
      await db.deliveries.createRun(sent);
      await db.deliveries.createRun(unchanged);
      expect(await db.deliveries.getRun(target.id, unchanged.id)).toEqual(unchanged);
      expect(await db.deliveries.latestRunByChannel('default')).toMatchObject([{ run: sent }]);
      await db.deliveries.createRun(nothing);
      await db.deliveries.createRun(busy);
      expect(await db.deliveries.latestRun(target.id, false)).toEqual(nothing);
      await db.deliveries.createRun(delist);
      await db.deliveries.createRun(current);
      expect(await db.deliveries.comparableRun(target.id, current.id)).toEqual(unchanged);
      expect(await db.deliveries.comparableRun(target.id, unchanged.id)).toEqual(current);
      await db.deliveries.updateRun({ ...current, reason: 'broken_criteria', content_hash: 'b' });
      expect(await db.deliveries.getRun(target.id, current.id)).toMatchObject({
        reason: 'broken_criteria',
        content_hash: 'b'
      });
    });

    it('stores what the fields of the channel were called before', async () => {
      const target = newTarget({ renamed_fields: { title: 'name' } });
      await db.deliveries.createTarget(target);
      expect((await db.deliveries.getTargetById(target.id))?.renamed_fields).toEqual({
        title: 'name'
      });
      await db.deliveries.updateTarget({ ...target, renamed_fields: { name: 'label' } });
      expect((await db.deliveries.getTargetById(target.id))?.renamed_fields).toEqual({
        name: 'label'
      });
    });

    it('stores the fast path, and tells its runs from the others', async () => {
      const fast_path = { fields: ['price'], key_fields: ['sku'] };
      const target = newTarget({ fast_path });
      await db.deliveries.createTarget(target);
      expect((await db.deliveries.getTargetById(target.id))?.fast_path).toEqual(fast_path);
      await db.deliveries.updateTarget({ ...target, fast_path: null });
      expect((await db.deliveries.getTargetById(target.id))?.fast_path).toBeNull();

      const full = newRun(target, { status: 'succeeded', finished_at: now });
      await db.deliveries.createRun(full);
      expect(await db.deliveries.latestRun(target.id, true)).toBeNull();
      const fast = newRun(target, { fast_path: true, created_at: later });
      await db.deliveries.createRun(fast);
      expect(await db.deliveries.hasActiveRun(target.id, true)).toBe(true);
      expect(await db.deliveries.hasActiveRun(target.id, false)).toBe(false);
      expect(await db.deliveries.hasActiveRun(target.id)).toBe(true);
      await db.deliveries.updateRun({ ...fast, status: 'succeeded', finished_at: later });
      expect(await db.deliveries.hasActiveRun(target.id, true)).toBe(false);
      expect((await db.deliveries.latestRun(target.id, true))?.id).toBe(fast.id);
      expect(await db.deliveries.latestRun(target.id, false)).toEqual(full);
      expect(await db.deliveries.latestRunByChannel('default')).toMatchObject([{ run: full }]);

      await db.deliveries.createRun(newRun(target, { created_at: later }));
      expect(await db.deliveries.hasActiveRun(target.id, true)).toBe(false);
    });

    it('keeps what the fast path compares with until the target goes', async () => {
      const target = newTarget();
      await db.deliveries.createTarget(target);
      expect(await db.deliveries.getBaseline(target.id)).toBeNull();
      for (const position of [12, null]) {
        const baseline = {
          target_id: target.id,
          layout: 'layout',
          position,
          matched: position === null ? null : ['chair'],
          unconfirmed: position === null ? [] : ['lamp'],
          access: position === null ? null : 'all'
        };
        await db.deliveries.saveBaseline(baseline);
        expect(await db.deliveries.getBaseline(target.id)).toEqual(baseline);
      }
      await db.deliveries.deleteBaseline(target.id);
      expect(await db.deliveries.getBaseline(target.id)).toBeNull();
      await db.deliveries.saveBaseline({
        target_id: target.id,
        layout: 'layout',
        position: 1,
        matched: null,
        unconfirmed: [],
        access: null
      });
      await db.deliveries.deleteTarget('default', 'web', target.id);
      expect(await db.deliveries.getBaseline(target.id)).toBeNull();
    });

    it('keeps whether a target is sent only changes, and what each delivery to it held', async () => {
      const target = newTarget({ send: 'changes', follows: 'live' });
      await db.deliveries.createTarget(target);
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ send: 'changes' });
      await db.deliveries.updateTarget({ ...target, send: 'everything' });
      expect(await db.deliveries.getTargetById(target.id)).toMatchObject({ send: 'everything' });
      const run = newRun(target);
      await db.deliveries.createRun(run);
      const held = { content: 'changes' as const, removed_records: 2 };
      await db.deliveries.updateRun({ ...run, ...held });
      expect(await db.deliveries.getRun(target.id, run.id)).toMatchObject(held);
    });

    it('keeps what a target was sent last until the target goes', async () => {
      const target = newTarget();
      await db.deliveries.createTarget(target);
      expect(await db.deliveries.getHolding(target.id)).toBeNull();
      for (const run_id of ['first', 'second']) {
        const holding = { target_id: target.id, run_id, locale: 'en' };
        await db.deliveries.saveHolding(holding);
        expect(await db.deliveries.getHolding(target.id)).toEqual(holding);
      }
      await db.deliveries.deleteTarget('default', 'web', target.id);
      expect(await db.deliveries.getHolding(target.id)).toBeNull();
    });

    it('deletes finished runs created before a time', async () => {
      const target = newTarget();
      await db.deliveries.createTarget(target);
      const old = newRun(target, { status: 'succeeded', finished_at: now });
      const oldFailed = newRun(target, { status: 'failed', finished_at: now });
      const oldQueued = newRun(target);
      const recent = newRun(target, { created_at: later, status: 'succeeded' });
      for (const run of [old, oldFailed, oldQueued, recent]) {
        await db.deliveries.createRun(run);
      }

      expect(await db.deliveries.deleteRunsBefore(new Date('2026-01-01T12:30:00.000Z'))).toBe(2);
      expect((await db.deliveries.listRuns(target.id, 10)).map(run => run.id).sort()).toEqual(
        [oldQueued.id, recent.id].sort()
      );
    });
  });
}

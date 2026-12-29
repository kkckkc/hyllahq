import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AttributeDb } from '../../domain/attributes/db/attributesDatabase';
import type { EntityDb } from '../../domain/entities/db/entitiesDatabase';
import type {
  TranslationJobDb,
  TranslationJobItemDb,
  TranslationScope
} from '../../domain/translations/db/translationsDatabase';
import { setValue, type WriteContext } from '../../domain/values/valueService';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const context: WriteContext = { workspaceId: 'default', actor: null };
const scope: TranslationScope = { locale: 'sv-SE', sourceLocale: 'en' };
const todo = {
  ...scope,
  statuses: ['missing', 'outdated'] as const,
  stage: 'open' as const,
  limit: 50
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`translations (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let entityTypeId: string;
    let familyId: string;
    let groupId: string;

    const attribute = async (code: string, changes: Partial<AttributeDb> = {}) => {
      const created: AttributeDb = {
        id: `attr-${code}`,
        workspace_id: 'default',
        code,
        label: code,
        labels: {},
        description: '',
        type: 'text',
        config: {},
        localizable: true,
        scopable: true,
        key_attribute: false,
        overridable: false,
        sources: ['ui', 'rule:*', '*'],
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        archived: false,
        created_at: now,
        updated_at: now,
        ...changes
      };
      await db.attributes.createAttribute(created);
      await db.attributes.setAttributeGroups('default', created.id, [groupId]);
      return created.id;
    };

    const entity = async (id: string, status: EntityDb['status'] = 'active') => {
      await db.entities.createEntity({
        id,
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status,
        created_at: now,
        updated_at: now
      });
      return id;
    };

    const set = (entityId: string, attributeId: string, locale: string, value: unknown) =>
      setValue(db, context, { entityId, attributeId, locale, source: 'ui' }, value);

    beforeEach(async () => {
      ({ db, dispose } = await create());
      for (const [code, fallback] of [
        ['en', null],
        ['sv-SE', 'en']
      ] as const) {
        await db.locales.createLocale({
          workspace_id: 'default',
          code,
          label: code,
          fallback_code: fallback,
          enabled: true,
          created_at: now
        });
      }
      entityTypeId = randomUUID();
      familyId = randomUUID();
      groupId = randomUUID();
      await db.entities.createEntityType({
        id: entityTypeId,
        workspace_id: 'default',
        code: 'product',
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
      await db.attributes.createGroup({
        id: groupId,
        workspace_id: 'default',
        code: 'all',
        label: 'All',
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        sources: null,
        created_at: now,
        updated_at: now
      });
      await db.entities.setEntityTypeGroups('default', entityTypeId, [groupId]);
    });

    afterEach(() => dispose());

    it('lists missing and outdated translations of text values, and counts them', async () => {
      const name = await attribute('name');
      const weight = await attribute('weight', { type: 'number', config: {} });
      const a = await entity('a');
      const b = await entity('b');
      const c = await entity('c');
      const gone = await entity('gone', 'archived');

      await set(a, name, 'en', 'Jacket');
      await set(a, weight, 'en', 3);
      await set(b, name, 'en', 'Tent');
      await set(b, name, 'sv-SE', 'Tält');
      await set(b, name, 'en', 'Two person tent');
      await set(c, name, 'en', 'Pants');
      await set(c, name, 'sv-SE', 'Byxor');
      await set(gone, name, 'en', 'Old');

      expect(await db.translations.listQueue('default', todo)).toEqual([
        {
          entity_id: a,
          entity_type_id: entityTypeId,
          attribute_id: name,
          catalog: '',
          channel: '',
          status: 'missing',
          change_request_id: null
        },
        {
          entity_id: b,
          entity_type_id: entityTypeId,
          attribute_id: name,
          catalog: '',
          channel: '',
          status: 'outdated',
          change_request_id: null
        }
      ]);
      expect(await db.translations.counts('default', scope)).toEqual({
        total: 3,
        missing: 1,
        outdated: 1,
        in_review: 0,
        at_service: 0
      });

      const outdated = await db.translations.listQueue('default', {
        ...todo,
        statuses: ['outdated']
      });
      expect(outdated.map(row => row.entity_id)).toEqual([b]);
      const page = await db.translations.listQueue('default', { ...todo, limit: 1 });
      expect(page.map(row => row.entity_id)).toEqual([a]);
      const next = await db.translations.listQueue('default', { ...todo, after: page[0]! });
      expect(next.map(row => row.entity_id)).toEqual([b]);
    });

    it('narrows to an entity type, catalogs and attributes', async () => {
      const name = await attribute('name');
      const a = await entity('a');
      await set(a, name, 'en', 'Jacket');

      const ids = async (narrowed: Partial<TranslationScope>) =>
        (await db.translations.listQueue('default', { ...todo, ...narrowed })).map(
          row => row.entity_id
        );
      expect(await ids({ entityTypeId })).toEqual([a]);
      expect(await ids({ entityTypeId: 'other' })).toEqual([]);
      expect(await ids({ attributeIds: [name] })).toEqual([a]);
      expect(await ids({ attributeIds: [] })).toEqual([]);
      expect(await ids({ inCatalogs: [] })).toEqual([]);
      expect(await ids({ inCatalogs: ['retail'] })).toEqual([]);
      // A family that hides the attribute has nothing to translate
      await db.entities.setFamilyHiddenAttributes('default', familyId, [name]);
      expect(await ids({})).toEqual([]);
    });

    it('puts translations a pending change request proposes in review', async () => {
      const name = await attribute('name');
      const a = await entity('a');
      await set(a, name, 'en', 'Jacket');
      const request = {
        id: 'request-1',
        workspace_id: 'default',
        entity_id: a,
        title: 'Translation',
        status: 'pending' as const,
        author: null,
        submitted_at: now,
        decided_by: null,
        decision_token: null,
        decided_at: null,
        decision_comment: null,
        job_run_id: null,
        rule_code: null,
        created_at: now,
        updated_at: now
      };
      await db.changeRequests.insertRequest(request, [
        {
          request_id: request.id,
          attribute_id: name,
          locale: 'sv-SE',
          catalog: '',
          channel: '',
          value: 'Jacka',
          base_value: null,
          source: 'ui',
          raw_ref: null,
          inputs_hash: null
        }
      ]);

      expect(await db.translations.listQueue('default', todo)).toEqual([]);
      const inReview = await db.translations.listQueue('default', { ...todo, stage: 'in_review' });
      expect(inReview).toMatchObject([{ entity_id: a, change_request_id: 'request-1' }]);
      expect(await db.translations.counts('default', scope)).toEqual({
        total: 1,
        missing: 0,
        outdated: 0,
        in_review: 1,
        at_service: 0
      });

      await db.changeRequests.updateRequest({ ...request, status: 'withdrawn' }, 'pending');
      expect(await db.translations.listQueue('default', todo)).toMatchObject([{ entity_id: a }]);
    });

    describe('jobs sent to a translation service', () => {
      const job = (id: string, changes: Partial<TranslationJobDb> = {}): TranslationJobDb => ({
        id,
        workspace_id: 'default',
        service: 'ext.memory',
        name: `Job ${id}`,
        locale: 'sv-SE',
        source_locale: 'en',
        status: 'sending',
        external_id: null,
        message: null,
        created_by: null,
        created_at: now,
        updated_at: now,
        completed_at: null,
        ...changes
      });
      const item = (
        jobId: string,
        entityId: string,
        attributeId: string,
        changes: Partial<TranslationJobItemDb> = {}
      ): TranslationJobItemDb => ({
        job_id: jobId,
        key: `${entityId}/${attributeId}/*`,
        workspace_id: 'default',
        entity_id: entityId,
        attribute_id: attributeId,
        locale: 'sv-SE',
        catalog: '',
        channel: '',
        source_value: 'Jacket',
        source_sequence: 1,
        status: 'sent',
        value: null,
        details: null,
        change_request_id: null,
        error: null,
        returned_at: null,
        ...changes
      });

      it('keeps jobs and their values, and lists them newest first', async () => {
        const name = await attribute('name');
        const a = await entity('a');
        const b = await entity('b');
        const first = job('job-1');
        const second = job('job-2', { created_at: new Date('2026-01-02T12:00:00.000Z') });
        await db.translations.insertJob(first, [item(first.id, a, name), item(first.id, b, name)]);
        await db.translations.insertJob(second, []);

        expect(await db.translations.getJob('default', first.id)).toEqual(first);
        expect(await db.translations.getJob('other', first.id)).toBeNull();
        expect((await db.translations.listJobs('default', { limit: 10 })).map(j => j.id)).toEqual([
          second.id,
          first.id
        ]);
        expect(
          (
            await db.translations.listJobs('default', {
              before: { created_at: second.created_at, id: second.id },
              limit: 10
            })
          ).map(j => j.id)
        ).toEqual([first.id]);
        expect(await db.translations.listJobs('default', { locale: 'en', limit: 10 })).toEqual([]);
        expect(await db.translations.listItems(first.id)).toEqual([
          item(first.id, a, name),
          item(first.id, b, name)
        ]);
        expect(await db.translations.getItems(first.id, [`${b}/${name}/*`, 'none'])).toEqual([
          item(first.id, b, name)
        ]);
      });

      it('saves a job only from the status it was read in', async () => {
        const sending = job('job-1');
        await db.translations.insertJob(sending, []);
        const started = { ...sending, status: 'in_progress' as const, external_id: 'x-1' };

        expect(await db.translations.updateJob(started, 'sending')).toBe(true);
        expect(await db.translations.updateJob({ ...started, status: 'failed' }, 'sending')).toBe(
          false
        );
        expect(await db.translations.getJob('default', sending.id)).toEqual(started);
        expect((await db.translations.listJobsInProgress()).map(j => j.id)).toEqual([sending.id]);
      });

      it('records what was returned, and counts and closes the rest', async () => {
        const name = await attribute('name');
        const a = await entity('a');
        const b = await entity('b');
        const c = await entity('c');
        const sent = job('job-1', { status: 'in_progress' });
        await db.translations.insertJob(sent, [
          item(sent.id, a, name),
          item(sent.id, b, name),
          item(sent.id, c, name)
        ]);
        const returned = {
          ...item(sent.id, a, name),
          status: 'applied' as const,
          value: 'Jacka',
          details: { translator: 'Anna' },
          returned_at: now
        };
        await db.translations.updateItem(returned);
        await db.translations.updateItem({
          ...item(sent.id, b, name),
          status: 'failed',
          error: 'Too long'
        });

        expect(await db.translations.listItems(sent.id, { status: 'applied' })).toEqual([returned]);
        expect(
          await db.translations.latestReturned('default', {
            entity_id: a,
            attribute_id: name,
            locale: 'sv-SE',
            catalog: '',
            channel: ''
          })
        ).toEqual({ job: sent, item: returned });
        expect(
          await db.translations.latestReturned('default', {
            entity_id: b,
            attribute_id: name,
            locale: 'sv-SE',
            catalog: '',
            channel: ''
          })
        ).toBeNull();

        expect(await db.translations.closeSentItems(sent.id, 'cancelled', null)).toBe(1);
        const counts = await db.translations.countItems([sent.id, 'none']);
        expect(counts.sort((x, y) => x.status.localeCompare(y.status))).toEqual([
          { job_id: sent.id, status: 'applied', count: 1 },
          { job_id: sent.id, status: 'cancelled', count: 1 },
          { job_id: sent.id, status: 'failed', count: 1 }
        ]);
      });

      it('takes values at a service out of the queue until they are returned', async () => {
        const name = await attribute('name');
        const a = await entity('a');
        const b = await entity('b');
        await set(a, name, 'en', 'Jacket');
        await set(b, name, 'en', 'Tent');
        const sent = job('job-1', { status: 'in_progress' });
        await db.translations.insertJob(sent, [item(sent.id, a, name)]);

        expect((await db.translations.listQueue('default', todo)).map(r => r.entity_id)).toEqual([
          b
        ]);
        const atService = await db.translations.listQueue('default', {
          ...todo,
          stage: 'at_service'
        });
        expect(atService.map(row => row.entity_id)).toEqual([a]);
        expect(await db.translations.counts('default', scope)).toEqual({
          total: 2,
          missing: 1,
          outdated: 0,
          in_review: 0,
          at_service: 1
        });
        // A translation into another locale is not this one
        expect(
          await db.translations.counts('default', { locale: 'en', sourceLocale: 'sv-SE' })
        ).toMatchObject({ at_service: 0 });

        await db.translations.closeSentItems(sent.id, 'cancelled', null);
        expect((await db.translations.listQueue('default', todo)).map(r => r.entity_id)).toEqual([
          a,
          b
        ]);
      });

      it('finds the values a change request proposes', async () => {
        const name = await attribute('name');
        const a = await entity('a');
        await db.changeRequests.insertRequest(
          {
            id: 'request-1',
            workspace_id: 'default',
            entity_id: a,
            title: 'Translation',
            status: 'pending',
            author: null,
            submitted_at: now,
            decided_by: null,
            decision_token: null,
            decided_at: null,
            decision_comment: null,
            job_run_id: null,
            rule_code: null,
            created_at: now,
            updated_at: now
          },
          []
        );
        const sent = job('job-1', { status: 'in_progress' });
        const submitted = item(sent.id, a, name, {
          status: 'submitted',
          value: 'Jacka',
          change_request_id: 'request-1',
          returned_at: now
        });
        await db.translations.insertJob(sent, [submitted]);

        expect(await db.translations.listItemsOfRequest('default', 'request-1')).toEqual([
          submitted
        ]);
        expect(await db.translations.listItemsOfRequest('default', 'none')).toEqual([]);
      });
    });

    it('reads what a source was at a change sequence', async () => {
      const name = await attribute('name');
      const a = await entity('a');
      await set(a, name, 'en', 'Tent');
      await set(a, name, 'sv-SE', 'Tält');
      await set(a, name, 'en', 'Two person tent');
      const translation = (await db.values.listCandidates('default', [a])).find(
        candidate => candidate.locale === 'sv-SE'
      )!;

      const source = { locale: 'en', catalog: '', channel: '' };
      expect(
        await db.translations.sourceAt('default', [a], name, source, translation.source_sequence!)
      ).toEqual({ value: 'Tent' });
      expect(await db.translations.sourceAt('default', [a], name, source, 0)).toBeNull();
    });
  });
}

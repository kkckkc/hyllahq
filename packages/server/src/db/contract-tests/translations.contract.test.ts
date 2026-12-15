import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AttributeDb } from '../../domain/attributes/db/attributesDatabase';
import type { EntityDb } from '../../domain/entities/db/entitiesDatabase';
import type { TranslationScope } from '../../domain/translations/db/translationsDatabase';
import { setValue, type WriteContext } from '../../domain/values/valueService';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const context: WriteContext = { workspaceId: 'default', actor: null };
const scope: TranslationScope = { locale: 'sv-SE', sourceLocale: 'en' };
const todo = { ...scope, statuses: ['missing', 'outdated'] as const, inReview: false, limit: 50 };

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
          channel: '',
          status: 'missing',
          change_request_id: null
        },
        {
          entity_id: b,
          entity_type_id: entityTypeId,
          attribute_id: name,
          channel: '',
          status: 'outdated',
          change_request_id: null
        }
      ]);
      expect(await db.translations.counts('default', scope)).toEqual({
        total: 3,
        missing: 1,
        outdated: 1,
        in_review: 0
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
        created_at: now,
        updated_at: now
      };
      await db.changeRequests.insertRequest(request, [
        {
          request_id: request.id,
          attribute_id: name,
          locale: 'sv-SE',
          channel: '',
          value: 'Jacka',
          base_value: null
        }
      ]);

      expect(await db.translations.listQueue('default', todo)).toEqual([]);
      const inReview = await db.translations.listQueue('default', { ...todo, inReview: true });
      expect(inReview).toMatchObject([{ entity_id: a, change_request_id: 'request-1' }]);
      expect(await db.translations.counts('default', scope)).toEqual({
        total: 1,
        missing: 0,
        outdated: 0,
        in_review: 1
      });

      await db.changeRequests.updateRequest({ ...request, status: 'withdrawn' }, 'pending');
      expect(await db.translations.listQueue('default', todo)).toMatchObject([{ entity_id: a }]);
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

      expect(
        await db.translations.sourceAt('default', [a], name, 'en', '', translation.source_sequence!)
      ).toEqual({ value: 'Tent' });
      expect(await db.translations.sourceAt('default', [a], name, 'en', '', 0)).toBeNull();
    });
  });
}

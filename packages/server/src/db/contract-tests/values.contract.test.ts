import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AttributeDb } from '../../domain/attributes/db/attributesDatabase';
import type { EntityDb } from '../../domain/entities/db/entitiesDatabase';
import {
  keyOf,
  rebuildAllProjections,
  removeValue,
  setValue,
  setValueState,
  ValueError,
  ValueRevisionError,
  type WriteContext
} from '../../domain/values/valueService';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const context: WriteContext = { workspaceId: 'default', actor: 'tester' };

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof DatabaseError ? error.code : error;
  }
  return null;
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`values (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let text: AttributeDb;
    let entityTypeId: string;
    let allGroupId: string;
    let familyId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      text = {
        id: randomUUID(),
        workspace_id: 'default',
        code: 'description',
        label: 'Description',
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
        updated_at: now
      };
      await db.attributes.createAttribute(text);
      // sv-FI falls back to sv-SE, which falls back to en
      for (const [code, fallback] of [
        ['en', null],
        ['sv-SE', 'en'],
        ['sv-FI', 'sv-SE']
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
      for (const code of ['web', 'print']) {
        await db.locales.createChannel({
          workspace_id: 'default',
          code,
          label: code,
          locale_codes: ['en'],
          catalog_code: null,
          category_trees: [],
          syndication_level: null,
          currency_codes: [],
          attribute_mappings: [],
          templates: [],
          created_at: now
        });
      }
      entityTypeId = randomUUID();
      familyId = randomUUID();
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

      // Values are only accepted for attributes of the family, so one base group holds them all
      allGroupId = randomUUID();
      await db.attributes.createGroup({
        id: allGroupId,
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
      await db.entities.setEntityTypeGroups('default', entityTypeId, [allGroupId]);
      await db.attributes.setAttributeGroups('default', text.id, [allGroupId]);
    });

    afterEach(() => dispose());

    const entity = async (parentId: string | null = null) => {
      const created: EntityDb = {
        id: randomUUID(),
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        family_id: familyId,
        parent_id: parentId,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: now,
        updated_at: now
      };
      await db.entities.createEntity(created);
      return created.id;
    };

    const set = (
      entityId: string,
      source: string,
      value: unknown,
      where: { locale?: string; catalog?: string; channel?: string } = {}
    ) => setValue(db, context, { entityId, attributeId: text.id, source, ...where }, value);

    const resolved = async (entityId: string) =>
      (await db.values.getResolved('default', entityId))?.[text.id] ?? {};

    it('only accepts a locale or channel the attribute declares and that exists', async () => {
      const id = await entity();
      await expect(set(id, 'ui', 'x', { locale: 'de' })).rejects.toThrow(/Locale 'de' not found/);
      await expect(set(id, 'ui', 'x', { channel: 'tv' })).rejects.toThrow(/Channel 'tv' not found/);

      const plain = {
        ...text,
        id: randomUUID(),
        code: 'plain',
        localizable: false,
        scopable: false
      };
      await db.attributes.createAttribute(plain);
      await db.attributes.setAttributeGroups('default', plain.id, [allGroupId]);
      const address = { entityId: id, attributeId: plain.id, source: 'ui' };
      await expect(setValue(db, context, { ...address, locale: 'en' }, 'x')).rejects.toThrow(
        /does not vary by locale/
      );
      await expect(setValue(db, context, { ...address, channel: 'web' }, 'x')).rejects.toThrow(
        /does not vary by channel/
      );
      await setValue(db, context, address, 'x');
      expect((await db.values.getResolved('default', id))?.[plain.id]).toEqual({
        '||': 'x'
      });
    });

    it('keeps one candidate per source and address', async () => {
      const id = await entity();
      await set(id, 'erp', 'one');
      await set(id, 'erp', 'two');
      await set(id, 'ui', 'by hand');
      await set(id, 'ui', 'en', { locale: 'en' });

      const candidates = await db.values.listCandidates('default', [id]);
      expect(candidates).toHaveLength(3);
      expect(candidates.find(c => c.source === 'erp')?.value).toBe('two');
    });

    it('finds the latest revision at the exact candidate address, including removal', async () => {
      const id = await entity();
      const address = {
        entityId: id,
        attributeId: text.id,
        locale: 'en',
        catalog: '',
        channel: 'web',
        source: 'ui'
      };
      const key = keyOf(context.workspaceId, address);
      const latest = () => db.values.latestCandidateChangeSequence(key);
      expect(await latest()).toBeNull();
      await setValue(db, context, address, 'original');
      const revision = (await db.values.listChangeSets(context.workspaceId)).at(-1)!.sequence;

      await setValue(db, context, { ...address, source: 'erp' }, 'another source');
      await setValue(db, context, { ...address, locale: 'sv-SE' }, 'another locale');
      await setValue(db, context, { ...address, channel: '' }, 'no channel');
      await setValue(db, context, { ...address, entityId: await entity() }, 'another record');
      expect(await latest()).toBe(revision);
      expect(await db.values.latestCandidateChangeSequence({ ...key, workspace_id: 'other' })).toBe(
        null
      );

      await removeValue(db, context, address);
      const removal = (await db.values.listChangeSets(context.workspaceId)).at(-1)!.sequence;
      expect(await db.values.getCandidate(key)).toBeNull();
      expect(await latest()).toBe(removal);
    });

    it('rolls back a candidate write when its expected revision is stale', async () => {
      const address = { entityId: await entity(), attributeId: text.id, source: 'ui' };
      const key = keyOf(context.workspaceId, address);
      await setValue(db, context, address, 'original');
      const expectedSequence = (await db.values.latestCandidateChangeSequence(key))!;
      await removeValue(db, context, address);
      const removal = await db.values.latestCandidateChangeSequence(key);

      await expect(
        setValue(db, { ...context, expectedSequence }, address, 'original')
      ).rejects.toThrow(ValueRevisionError);
      expect(await db.values.getCandidate(key)).toBeNull();
      expect(await db.values.latestCandidateChangeSequence(key)).toBe(removal);
    });

    it('finds the entities holding an exact active value at an address', async () => {
      const [a, b, c] = [await entity(), await entity(), await entity()];
      await set(a, 'ui', 'same', { locale: 'en' });
      await set(b, 'erp', 'same', { locale: 'en' });
      await set(c, 'ui', 'other', { locale: 'en' });
      await set(c, 'ui', 'same', { locale: 'sv-SE' });

      const holders = (locale: string, value: unknown) =>
        db.values.listEntityIdsWithValue(
          'default',
          text.id,
          { locale, catalog: '', channel: '' },
          value
        );
      expect((await holders('en', 'same')).toSorted()).toEqual([a, b].toSorted());
      expect(await holders('sv-SE', 'same')).toEqual([c]);
      expect(await holders('en', 'missing')).toEqual([]);
    });

    it('rejects candidates for another workspace or unknown entity', async () => {
      const key = {
        workspace_id: 'default',
        entity_id: randomUUID(),
        attribute_id: text.id,
        locale: '',
        catalog: '',
        channel: '',
        source: 'ui'
      };
      const candidate = {
        ...key,
        state: 'active' as const,
        value: 'x',
        number: null,
        actor: null,
        token: null,
        job: null,
        raw_ref: null,
        source_locale: null,
        source_sequence: null,
        updated_at: now,
        reviewed_by: null,
        reviewed_at: null,
        reviewed_over: null
      };
      expect(await codeOf(db.values.upsertCandidate(candidate))).toBe('foreign');
      const id = await entity();
      expect(
        await codeOf(
          db.values.upsertCandidate({
            ...candidate,
            entity_id: id,
            workspace_id: 'other'
          })
        )
      ).toBe('foreign');
    });

    it('stores who confirmed a value and what it replaced', async () => {
      const id = await entity();
      await set(id, 'ui', 'x');
      const [stored] = await db.values.listCandidates('default', [id]);
      expect(stored).toMatchObject({ reviewed_by: null, reviewed_at: null, reviewed_over: null });

      const mark = { reviewed_by: 'someone', reviewed_at: now, reviewed_over: { amount: 1 } };
      await db.values.upsertCandidate({ ...stored!, ...mark });
      expect(await db.values.getCandidate(stored!)).toEqual({ ...stored, ...mark });

      // Nothing was replaced
      await db.values.upsertCandidate({ ...stored!, ...mark, reviewed_over: null });
      expect(await db.values.getCandidate(stored!)).toMatchObject({
        reviewed_at: now,
        reviewed_over: null
      });
      await db.values.upsertCandidate(stored!);
      expect(await db.values.getCandidate(stored!)).toEqual(stored);
    });

    it('overrides an ERP value by hand', async () => {
      const id = await entity();
      await set(id, 'erp', 'from erp');
      expect(await resolved(id)).toEqual({ '||': 'from erp' });
      await set(id, 'ui', 'by hand');
      await set(id, 'erp', 'changed in erp');
      expect(await resolved(id)).toEqual({ '||': 'by hand' });
      await removeValue(db, context, {
        entityId: id,
        attributeId: text.id,
        source: 'ui'
      });
      expect(await resolved(id)).toEqual({ '||': 'changed in erp' });
    });

    it('combines locale fallback with a channel override', async () => {
      const id = await entity();
      await set(id, 'ui', 'english', { locale: 'en' });
      await set(id, 'ui', 'svenska', { locale: 'sv-SE' });
      await set(id, 'ui', 'svenska webb', { locale: 'sv-SE', catalog: '', channel: 'web' });
      await set(id, 'ui', 'suomenruotsi', { locale: 'sv-FI' });

      expect(await resolved(id)).toEqual({
        'en||': 'english',
        'sv-SE||': 'svenska',
        'sv-SE||web': 'svenska webb',
        'sv-FI||': 'suomenruotsi'
      });

      // A channel override for sv-FI is a different address that falls back to sv-SE web
      await set(id, 'erp', 'only in finland', {
        locale: 'sv-FI',
        catalog: '',
        channel: 'print'
      });
      expect((await resolved(id))?.['sv-FI||print']).toBe('only in finland');
    });

    it('lets sizes inherit from their colour and model, and follow later changes', async () => {
      const model = await entity();
      const colour = await entity(model);
      const size = await entity(colour);
      await set(model, 'ui', 'model text');
      expect(await resolved(size)).toEqual({ '||': 'model text' });

      await set(colour, 'ui', 'colour text');
      expect(await resolved(size)).toEqual({ '||': 'colour text' });
      expect(await resolved(model)).toEqual({ '||': 'model text' });

      await set(size, 'ui', 'size text');
      expect(await resolved(size)).toEqual({ '||': 'size text' });
      await removeValue(db, context, {
        entityId: size,
        attributeId: text.id,
        source: 'ui'
      });
      expect(await resolved(size)).toEqual({ '||': 'colour text' });
    });

    it('keeps proposals out of the result until they are accepted', async () => {
      const id = await entity();
      const address = {
        entityId: id,
        attributeId: text.id,
        source: 'ai:enrich'
      };
      await setValue(db, context, address, 'suggestion', { state: 'proposed' });
      expect(await resolved(id)).toEqual({});
      await setValueState(db, context, address, 'active');
      expect(await resolved(id)).toEqual({ '||': 'suggestion' });
      await setValueState(db, context, address, 'rejected');
      expect(await resolved(id)).toEqual({});
    });

    it('keeps where a value came from on the candidate and its change set', async () => {
      const id = await entity();
      const key = { entityId: id, attributeId: text.id, source: 'import:erp' };
      await setValue(
        db,
        {
          workspaceId: 'default',
          actor: 'tester',
          token: 'token-1',
          job: 'run-1',
          rawRef: "erp.csv, row 2, column 'Name'"
        },
        key,
        'from erp'
      );
      const candidate = await db.values.getCandidate({
        workspace_id: 'default',
        entity_id: id,
        attribute_id: text.id,
        locale: '',
        catalog: '',
        channel: '',
        source: 'import:erp'
      });
      expect(candidate).toMatchObject({
        actor: 'tester',
        token: 'token-1',
        job: 'run-1',
        raw_ref: "erp.csv, row 2, column 'Name'"
      });
      expect(candidate?.updated_at).toBeInstanceOf(Date);
      const [changeSet] = await db.values.listChangeSets('default');
      expect(changeSet).toMatchObject({
        actor: 'tester',
        token: 'token-1',
        job: 'run-1'
      });

      // A later write replaces all of it, so the candidate never mixes two writers
      await setValue(db, { workspaceId: 'default' }, key, 'changed');
      const rewritten = (await db.values.listCandidates('default', [id]))[0];
      expect(rewritten).toMatchObject({
        actor: null,
        token: null,
        job: null,
        raw_ref: null
      });
    });

    it('records every write in a change set with gapless, increasing sequences', async () => {
      const id = await entity();
      await set(id, 'erp', 'one');
      await set(id, 'erp', 'two');
      await removeValue(db, context, {
        entityId: id,
        attributeId: text.id,
        source: 'erp'
      });
      // Nothing to remove, so nothing is recorded
      expect(
        await removeValue(db, context, {
          entityId: id,
          attributeId: text.id,
          source: 'erp'
        })
      ).toBe(false);

      const sets = await db.values.listChangeSets('default');
      expect(sets.map(s => s.sequence)).toEqual([1, 2, 3]);
      expect(sets.every(s => s.actor === 'tester' && s.source === 'erp')).toBe(true);

      const changes = await db.values.listChanges('default', 0, 3);
      expect(changes.map(c => [c.sequence, c.old_value, c.new_value])).toEqual([
        [1, null, 'one'],
        [2, 'one', 'two'],
        [3, 'two', null]
      ]);
      expect((await db.values.listChanges('default', 1, 2)).map(c => c.sequence)).toEqual([2]);
    });

    it('stores nothing when a write fails', async () => {
      const id = await entity();
      await expect(set(id, 'ui', 42)).rejects.toThrow();
      await expect(
        setValue(db, context, { entityId: randomUUID(), attributeId: text.id, source: 'ui' }, 'x')
      ).rejects.toThrow(ValueError);

      // A failure after the candidate is written rolls back the candidate and the change set
      await expect(
        db.core.transaction(async tx => {
          await setValue(tx, context, { entityId: id, attributeId: text.id, source: 'ui' }, 'x');
          throw new Error('abort');
        })
      ).rejects.toThrow('abort');

      expect(await db.values.listCandidates('default', [id])).toEqual([]);
      expect(await db.values.listChangeSets('default')).toEqual([]);
      expect(await db.values.getResolved('default', id)).toBeNull();
    });

    it('rebuilds the projection from the candidates', async () => {
      const model = await entity();
      const size = await entity(model);
      await set(model, 'ui', 'model');
      await set(size, 'erp', 'size', { locale: 'en' });
      await set(size, 'ui', 'storlek', { locale: 'sv-SE', catalog: '', channel: 'web' });

      const before = [await resolved(model), await resolved(size)];
      await db.values.deleteAllResolved('default');
      expect(await db.values.getResolved('default', size)).toBeNull();

      await rebuildAllProjections(db, 'default');
      expect([await resolved(model), await resolved(size)]).toEqual(before);
    });
  });
}

import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setValue, type WriteContext } from '../../domain/values/valueService';
import type { DatabaseAdapter } from '../database';
import { reachCheckpoint, signIn } from './apiRequests';
import { databases } from './databases';

const base = '/api/workspaces/default/locales';
const now = new Date('2026-01-01T12:00:00.000Z');
const writer: WriteContext = { workspaceId: 'default', actor: 'tester' };

/** The repository's class: transactions on PostgreSQL have their own instances of it. */
const classOf = <T extends object>(repository: T): T => Object.getPrototypeOf(repository);

const failBeforeRebuild = (db: DatabaseAdapter) =>
  vi
    .spyOn(classOf(db.values), 'deleteAllResolved')
    .mockRejectedValueOnce(new Error('Refresh failed'));

/** Fails when the first record is already refreshed and the second is not. */
const failHalfway = (db: DatabaseAdapter) => {
  const repository = classOf(db.completeness);
  const replace = repository.replaceForEntity;
  let calls = 0;
  return vi.spyOn(repository, 'replaceForEntity').mockImplementation(function (
    this: DatabaseAdapter['completeness'],
    ...args
  ) {
    calls += 1;
    if (calls === 2) return Promise.reject(new Error('Refresh failed'));
    return replace.apply(this, args);
  });
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`concurrent locale PATCH requests (${driver})`, () => {
    let fixture: Awaited<ReturnType<typeof create>>;
    let call: Awaited<ReturnType<typeof signIn>>;

    beforeEach(async () => {
      fixture = await create();
      call = await signIn(fixture.db);
      for (const code of ['en', 'sv-SE']) {
        const created = await call('POST', base, { code, label: code, fallback_code: null });
        expect(created.status).toBe(201);
      }
    });

    afterEach(() => fixture?.dispose());

    /** On PostgreSQL the workspace's lock must be taken before the first write. */
    const expectLocked = async () => {
      if (!fixture.postgresConnection) return;
      const { url, schema } = fixture.postgresConnection;
      const sql = postgres(url, { max: 1, connection: schema ? { search_path: schema } : {} });
      try {
        const key = JSON.stringify(['hyllahq.locales', 'default']);
        const [row] = await sql`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS acquired
        `;
        expect(row?.['acquired']).toBe(false);
      } finally {
        await sql.end();
      }
    };

    /** Holds the first PATCH just before its write until the second has started its transaction. */
    const patchConcurrently = async (
      [firstCode, firstChanges]: [string, object],
      [secondCode, secondChanges]: [string, object]
    ) => {
      const { db } = fixture;
      const firstPaused = Promise.withResolvers<void>();
      const secondStarted = Promise.withResolvers<void>();
      const resumeFirst = Promise.withResolvers<void>();
      const transaction = db.core.transaction;
      let transactionsStarted = 0;
      db.core.transaction = callback => {
        transactionsStarted += 1;
        if (transactionsStarted === 2) secondStarted.resolve();
        if (transactionsStarted !== 1) return transaction(callback);

        return transaction(async tx => {
          const update = tx.locales.updateLocale;
          tx.locales.updateLocale = async (...args) => {
            firstPaused.resolve();
            await resumeFirst.promise;
            return update.apply(tx.locales, args);
          };
          try {
            return await callback(tx);
          } finally {
            tx.locales.updateLocale = update;
          }
        });
      };

      const first = call('PATCH', `${base}/${firstCode}`, firstChanges);
      const requests = [first];
      try {
        await reachCheckpoint(firstPaused.promise, first);
        await expectLocked();
        const second = call('PATCH', `${base}/${secondCode}`, secondChanges);
        requests.push(second);
        await reachCheckpoint(secondStarted.promise, second);
      } finally {
        resumeFirst.resolve();
        await Promise.allSettled(requests);
        db.core.transaction = transaction;
      }
      return (await Promise.all(requests)).map(response => response.status);
    };

    it('refuses the second of two fallbacks that would make a cycle', async () => {
      expect(
        await patchConcurrently(
          ['en', { fallback_code: 'sv-SE' }],
          ['sv-SE', { fallback_code: 'en' }]
        )
      ).toEqual([200, 400]);
      expect(await (await call('GET', base)).json()).toMatchObject([
        { code: 'en', fallback_code: 'sv-SE' },
        { code: 'sv-SE', fallback_code: null }
      ]);
    });

    it('preserves both edits when the patches change different fields', async () => {
      expect(
        await patchConcurrently(['en', { label: 'English' }], ['en', { review_translations: true }])
      ).toEqual([200, 200]);
      expect(await fixture.db.locales.getLocale('default', 'en')).toMatchObject({
        label: 'English',
        review_translations: true
      });
    });
  });

  describe.skipIf(skip)(`locale PATCH with a failing refresh (${driver})`, () => {
    let fixture: Awaited<ReturnType<typeof create>>;
    let call: Awaited<ReturnType<typeof signIn>>;
    let db: DatabaseAdapter;
    let attributeId: string;
    let variants: string[];

    beforeEach(async () => {
      fixture = await create();
      db = fixture.db;
      call = await signIn(db);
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
      await db.locales.createChannel({
        workspace_id: 'default',
        code: 'web',
        label: 'Web',
        locale_codes: ['en', 'sv-SE'],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: now
      });

      const typeId = randomUUID();
      const familyId = randomUUID();
      const groupId = randomUUID();
      attributeId = randomUUID();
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
      await db.attributes.createAttribute({
        id: attributeId,
        workspace_id: 'default',
        code: 'name',
        label: 'Name',
        description: '',
        type: 'text',
        config: {},
        localizable: true,
        scopable: false,
        key_attribute: false,
        overridable: false,
        sources: ['ui'],
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        archived: false,
        created_at: now,
        updated_at: now
      });
      await db.entities.setEntityTypeGroups('default', typeId, [groupId]);
      await db.attributes.setAttributeGroups('default', attributeId, [groupId]);
      await db.core.transaction(tx =>
        tx.requirements.setRequirements('default', 'entity_type', typeId, [
          { channel: 'web', attribute_id: attributeId }
        ])
      );

      const createEntity = async (parentId: string | null) => {
        const id = randomUUID();
        await db.entities.createEntity({
          id,
          workspace_id: 'default',
          entity_type_id: typeId,
          family_id: familyId,
          parent_id: parentId,
          variant_definition_id: null,
          axis_key: null,
          status: 'draft',
          created_at: now,
          updated_at: now
        });
        return id;
      };
      const write = (entityId: string, locale: string, value: string) =>
        setValue(db, writer, { entityId, attributeId, source: 'ui', locale }, value);

      // In Swedish a variant shows its own English value while the fallback is there, and the
      // Swedish value of the model without it
      const model = await createEntity(null);
      await write(model, 'sv-SE', 'Stol');
      variants = [await createEntity(model), await createEntity(model)];
      for (const id of variants) await write(id, 'en', 'Chair');
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      await fixture?.dispose();
    });

    const auditEntries = async () =>
      (
        await db.audit.listEntries({
          workspaceId: 'default',
          kind: 'locale',
          targetId: 'sv-SE',
          limit: 10,
          offset: 0
        })
      ).items;

    /** What is stored for each variant: its resolved values and the locales it is scored in. */
    const refreshed = () =>
      Promise.all(
        variants.map(async id => ({
          values: (await db.values.getResolved('default', id))?.[attributeId],
          locales: (await db.completeness.listForEntity('default', id)).map(row => row.locale)
        }))
      );

    const state = async () => ({
      locale: await db.locales.getLocale('default', 'sv-SE'),
      audit: await auditEntries(),
      refreshed: await refreshed()
    });

    const withFallback = { 'en||': 'Chair', 'sv-SE||': 'Chair' };
    const withoutFallback = { 'en||': 'Chair', 'sv-SE||': 'Stol' };

    it.each([
      {
        name: 'a fallback change, before the rebuild',
        fail: failBeforeRebuild,
        changes: { fallback_code: null },
        expected: { values: withoutFallback, locales: ['en', 'sv-SE'] }
      },
      {
        name: 'a fallback change, halfway through the rebuild',
        fail: failHalfway,
        changes: { fallback_code: null },
        expected: { values: withoutFallback, locales: ['en', 'sv-SE'] }
      },
      {
        name: 'disabling the locale, halfway through the rescoring',
        fail: failHalfway,
        changes: { enabled: false },
        expected: { values: withFallback, locales: ['en'] }
      },
      {
        name: 'both changes at once, halfway through the rebuild',
        fail: failHalfway,
        changes: { fallback_code: null, enabled: false },
        expected: { values: withoutFallback, locales: ['en'] }
      }
    ])('keeps nothing and refreshes on a retry: $name', async ({ fail, changes, expected }) => {
      const before = await state();
      const initial = { values: withFallback, locales: ['en', 'sv-SE'] };
      expect(before.refreshed).toEqual([initial, initial]);

      const spy = fail(db);
      expect((await call('PATCH', `${base}/sv-SE`, changes)).status).toBe(500);
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
      expect(await state()).toEqual(before);

      expect((await call('PATCH', `${base}/sv-SE`, changes)).status).toBe(200);
      const after = await state();
      expect(after.locale).toMatchObject(changes);
      expect(after.audit).toHaveLength(before.audit.length + 1);
      expect(after.refreshed).toEqual([expected, expected]);
    });
  });
}

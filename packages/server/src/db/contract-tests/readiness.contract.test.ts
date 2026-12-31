import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import type { IssueReach, StoredIssue } from '../../domain/readiness/db/readinessDatabase';
import { issueOf, type RecordIssue, toStoredIssue } from '../../domain/readiness/readinessIssues';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-01-01T13:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`readiness (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let root: string;
    let variant: string;
    let other: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      const typeId = randomUUID();
      const familyId = randomUUID();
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
      const entity = async (parent: string | null) => {
        const id = randomUUID();
        await db.entities.createEntity({
          id,
          workspace_id: 'default',
          entity_type_id: typeId,
          family_id: familyId,
          parent_id: parent,
          variant_definition_id: null,
          axis_key: null,
          status: 'active',
          created_at: now,
          updated_at: now
        });
        return id;
      };
      root = await entity(null);
      variant = await entity(await entity(root));
      other = await entity(null);
    });

    afterEach(() => dispose());

    const claim = (at = now, id = 'c1', limit = 10) =>
      db.core.transaction(tx => tx.readiness.claimStale(at, later, limit, id));

    it('replaces the rows of a record', async () => {
      const row = { channel: 'web', locale: 'en', status: 'ready' as const };
      await db.readiness.replaceForRoot('default', root, [row, { ...row, locale: 'sv' }]);
      await db.readiness.replaceForRoot('default', root, [{ ...row, status: 'not_ready' }]);
      expect(await db.readiness.listForRoot('default', root)).toEqual([
        { ...row, status: 'not_ready' }
      ]);
      expect(await db.readiness.listForRoot('default', other)).toEqual([]);
    });

    it('marks the root of a variant once', async () => {
      await db.readiness.markStale('default', { entityIds: [variant, root, 'gone'] }, 'a', now);
      expect(await claim()).toEqual([
        { workspace_id: 'default', entity_id: root, token: 'a', claim: 'c1', attempts: 0 }
      ]);
      expect(await claim()).toEqual([]);
    });

    it('takes single records before those of a whole workspace', async () => {
      await db.readiness.markStale('default', {}, 'all', now);
      await db.readiness.markStale('default', { entityIds: [other] }, 'one', now);
      // Marked with the rest again, it keeps its place
      await db.readiness.markStale('default', {}, 'again', now);
      expect((await claim(now, 'c1', 1)).map(stale => stale.entity_id)).toEqual([other]);
      expect((await claim(now, 'c2')).map(stale => stale.entity_id)).toEqual([root]);
    });

    it('tells a claim that was overtaken or marked again', async () => {
      const holds = (stale: Parameters<typeof db.readiness.holdsStale>[0]) =>
        db.core.transaction(tx => tx.readiness.holdsStale(stale));
      await db.readiness.markStale('default', { entityIds: [root] }, 'a', now);
      const [outdated] = await claim();
      const [current] = await claim(later, 'c2');
      expect(await holds(outdated!)).toBe(false);
      expect(await holds(current!)).toBe(true);
      await db.readiness.retryStale({ ...current!, attempts: 1 }, now);
      const [retried] = await claim(now, 'c3');
      expect(retried).toMatchObject({ attempts: 1 });
      await db.readiness.markStale('default', { entityIds: [root] }, 'b', now);
      await db.readiness.clearStale(retried!);
      const [renewed] = await claim(now, 'c4');
      expect(renewed).toMatchObject({ token: 'b', attempts: 0 });
      await db.readiness.clearStale(renewed!);
      expect(await holds(renewed!)).toBe(false);
    });

    it('removes the rows and marks of a deleted record', async () => {
      await db.readiness.replaceForRoot('default', other, [
        { channel: 'web', locale: 'en', status: 'ready' }
      ]);
      await db.readiness.markStale('default', { entityIds: [other] }, 'a', now);
      await db.core.transaction(tx => tx.entities.deleteEntity('default', other));
      expect(await db.readiness.listForRoot('default', other)).toEqual([]);
      expect(await claim()).toEqual([]);
    });

    describe('issues', () => {
      const issue = (
        entity_id: string,
        more: Partial<RecordIssue> = {},
        channel = 'web'
      ): StoredIssue =>
        toStoredIssue(
          channel,
          issueOf({ severity: 'blocking', code: 'required', entity_id, attribute_id: 'a', ...more })
        );
      const store = (rootId: string, ...issues: StoredIssue[]) =>
        db.core.transaction(tx => tx.readiness.replaceForRoot('default', rootId, [], issues));
      const list = async (more: Record<string, unknown> = {}) =>
        (
          await db.readiness.listIssues('default', {
            channel: 'web',
            limit: 50,
            offset: 0,
            ...more
          })
        ).map(({ issue: { code, attribute_id, locale, entity_ids } }) => ({
          code,
          attribute_id,
          locale,
          entity_ids
        }));
      const attributesFor = async (...reach: IssueReach[]) =>
        (await list({ reach })).map(row => row.attribute_id);

      beforeEach(async () => {
        for (const code of ['web', 'shop']) {
          await db.locales.createChannel({
            workspace_id: 'default',
            code,
            label: code,
            locale_codes: [],
            catalog_code: null,
            category_trees: [],
            syndication_level: 0,
            currency_codes: [],
            attribute_mappings: [],
            templates: [],
            created_at: now
          });
        }
      });

      it('gives one entry for what records of a product share', async () => {
        await store(root, issue(root), issue(variant), issue(variant, {}, 'shop'));
        await store(other, issue(other));
        const rows = await db.readiness.listIssues('default', {
          channel: 'web',
          limit: 50,
          offset: 0
        });
        expect(new Map(rows.map(row => [row.root_id, row.issue.entity_ids]))).toEqual(
          new Map([
            [root, [root, variant].sort()],
            [other, [other]]
          ])
        );
        expect(await db.readiness.countIssues('default', { channel: 'web' })).toEqual([
          { severity: 'blocking', code: 'required', issues: 2, records: 3 }
        ]);
        await store(root);
        expect(await list()).toEqual([
          { code: 'required', attribute_id: 'a', locale: null, entity_ids: [other] }
        ]);
      });

      it('limits by severity, kind and locale, and pages blocking issues first', async () => {
        await store(
          root,
          issue(root, { severity: 'warning', code: 'alt_text', attribute_id: null, locale: 'sv' }),
          issue(root, { locale: 'en' }),
          issue(root, { code: 'category', attribute_id: null })
        );
        const codes = async (more: Record<string, unknown>) =>
          (await list(more)).map(row => row.code);
        expect(await codes({})).toEqual(['category', 'required', 'alt_text']);
        expect(await codes({ limit: 1, offset: 1 })).toEqual(['required']);
        expect(await codes({ severity: 'warning' })).toEqual(['alt_text']);
        expect(await codes({ code: 'category' })).toEqual(['category']);
        expect(await codes({ locale: 'sv' })).toEqual(['category', 'alt_text']);
      });

      it('groups what products have in the same way, with the most records first', async () => {
        const rejected = (reason: string, entity: string) =>
          issue(entity, { code: 'rejected', attribute_id: null, message: reason });
        await store(
          root,
          issue(root, { attribute_id: 'b' }),
          issue(root),
          issue(variant),
          issue(root, { severity: 'warning', code: 'invalid', message: 'Too long' }),
          rejected('Bad GTIN', root)
        );
        await store(other, issue(other), rejected('No image', other));
        const groups = async (more: Record<string, unknown> = {}) =>
          (
            await db.readiness.listIssueGroups('default', {
              channel: 'web',
              limit: 50,
              offset: 0,
              ...more
            })
          ).map(({ issue: { code, attribute_id, message }, records, total }) => [
            code,
            attribute_id ?? message,
            records,
            total
          ]);
        const all = await groups();
        expect(all[0]).toEqual(['required', 'a', 3, 5]);
        expect(all.slice(1, 4).toSorted()).toEqual([
          ['rejected', 'Bad GTIN', 1, 5],
          ['rejected', 'No image', 1, 5],
          ['required', 'b', 1, 5]
        ]);
        expect(all[4]).toEqual(['invalid', 'a', 1, 5]);
        expect(await groups({ attribute_id: 'a' })).toEqual([
          ['required', 'a', 3, 2],
          ['invalid', 'a', 1, 2]
        ]);
        expect(await groups({ limit: 1, offset: 1, code: 'required' })).toEqual([
          ['required', 'b', 1, 2]
        ]);
        expect(await groups({ reach: [{ attributes: ['b'] }] })).toHaveLength(3);
        expect((await list({ attribute_id: 'b' })).map(row => row.attribute_id)).toEqual(['b']);
      });

      it('goes through every record once, whatever the size of the page', async () => {
        await store(root, issue(root), issue(variant), issue(root, { attribute_id: 'b' }));
        await store(other, issue(other));
        const seen: string[] = [];
        for (let after = undefined as Parameters<typeof next>[0]; ; ) {
          const [row] = await next(after);
          if (!row) break;
          seen.push(`${row.entity_id} ${row.issue.attribute_id}`);
          after = row;
        }
        expect(seen.toSorted()).toEqual(
          [`${root} a`, `${root} b`, `${variant} a`, `${other} a`].sort()
        );
        function next(cursor?: { root_id: string; issue_key: string; entity_id: string }) {
          return db.readiness.listIssueRecords('default', {
            channel: 'web',
            after: cursor,
            limit: 1
          });
        }
      });

      it('needs one entry of the reach to cover the attribute and the locale', async () => {
        await store(
          root,
          issue(root, { attribute_id: 'a', locale: 'en' }),
          issue(root, { attribute_id: 'b', locale: 'sv' }),
          issue(root, { attribute_id: null, code: 'category' })
        );
        expect(await attributesFor()).toEqual([]);
        expect(await attributesFor({})).toEqual([null, 'a', 'b']);
        expect(await attributesFor({ locales: ['en'] })).toEqual([null, 'a']);
        expect(await attributesFor({ attributes: ['b'] })).toEqual([null, 'b']);
        // Each covers half of both
        expect(
          await attributesFor(
            { locales: ['sv'], attributes: ['a'] },
            { locales: ['en'], attributes: ['b'] }
          )
        ).toEqual([null]);
        expect(
          await db.readiness.countIssues('default', {
            channel: 'web',
            reach: [{ locales: ['en'] }]
          })
        ).toHaveLength(2);
      });

      it('needs everything a check was judged on', async () => {
        await store(
          root,
          issue(root, {
            code: 'check',
            reads: [
              ['a', ''],
              ['b', 'en']
            ]
          })
        );
        expect(await attributesFor({ attributes: ['a', 'b'] })).toEqual(['a']);
        expect(await attributesFor({ attributes: ['a'] })).toEqual([]);
        expect(await attributesFor({ locales: ['sv'] })).toEqual([]);
        // Unlike what is about one value, this can take several grants
        expect(await attributesFor({ attributes: ['a'] }, { attributes: ['b'] })).toEqual(['a']);
      });

      it('leaves out records in catalogs out of reach', async () => {
        await db.catalogs.createCatalog({
          workspace_id: 'default',
          code: 'eu',
          label: 'EU',
          created_at: now
        });
        await db.catalogs.addToCatalog('default', other, 'eu', now);
        await store(root, issue(root));
        await store(other, issue(other));
        const reach = [{ catalogs: ['eu'] }];
        expect((await list({ reach })).map(row => row.entity_ids)).toEqual([[other]]);
        expect(await db.readiness.countIssues('default', { channel: 'web', reach })).toEqual([
          { severity: 'blocking', code: 'required', issues: 1, records: 1 }
        ]);
      });

      it('shows a fallback out of reach as a missing value', async () => {
        await store(
          root,
          issue(root, {
            severity: 'warning',
            code: 'fallback',
            locale: 'sv',
            fallback_locale: 'en'
          })
        );
        const asked = { channel: 'web', limit: 5, offset: 0 };
        const [hidden] = await db.readiness.listIssues('default', {
          ...asked,
          severity: 'blocking',
          reach: [{ locales: ['sv'] }]
        });
        expect(hidden!.issue).toMatchObject({
          severity: 'blocking',
          code: 'required',
          fallback_locale: null
        });
        const [shown] = await db.readiness.listIssues('default', {
          ...asked,
          reach: [{ locales: ['sv', 'en'] }]
        });
        expect(shown!.issue).toMatchObject({ code: 'fallback', fallback_locale: 'en' });
      });

      it('goes with the rejection, the record and the channel, and not for archived ones', async () => {
        const rejection = {
          id: randomUUID(),
          workspace_id: 'default',
          channel_code: 'web',
          entity_id: root,
          locale: '',
          field: null,
          code: null,
          reason: 'No',
          created_at: now
        };
        await db.rejections.createRejections([rejection]);
        await store(
          root,
          issue(root, {
            code: 'rejected',
            attribute_id: null,
            rejection: {
              id: rejection.id,
              channel: 'web',
              entity_id: root,
              locale: '',
              field: null,
              code: null,
              reason: 'No',
              created_at: now.toISOString()
            }
          }),
          issue(variant),
          issue(root, {}, 'shop')
        );
        await store(other, issue(other));
        await db.rejections.deleteRejection('default', rejection.id);
        expect((await list()).map(row => row.code)).toEqual(['required', 'required']);
        await db.core.transaction(tx => tx.entities.deleteEntity('default', other));
        expect((await list()).map(row => row.entity_ids)).toEqual([[variant]]);
        const product = (await db.entities.getEntity('default', root))!;
        await db.entities.updateEntity({ ...product, status: 'archived' });
        expect(await list()).toEqual([]);
        await db.locales.deleteChannel('default', 'shop');
        expect(await db.readiness.countIssues('default', { channel: 'shop' })).toEqual([]);
      });

      it('counts the products that wait', async () => {
        expect(await db.readiness.countStale('default')).toBe(0);
        await db.readiness.markStale('default', {}, 'a', now);
        expect(await db.readiness.countStale('default')).toBe(2);
      });
    });
  });
}

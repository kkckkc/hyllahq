import { randomUUID } from 'node:crypto';
import { publicationOptionFields } from '@hyllahq/api-types/releasesContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newPlan, saveRelease } from '../../domain/releases/releaseStore';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = new Date('2026-01-01T12:00:00.000Z');
const options = publicationOptionFields.parse({ timing: { mode: 'now' }, targets: ['target'] });

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`releases (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    const newRelease = async (workspace_id = 'default') => {
      const id = randomUUID();
      const number = await db.core.transaction(tx =>
        tx.releases.createRelease({
          id,
          workspace_id,
          name: 'Launch',
          created_by: 'anna',
          token_id: null,
          created_at: at,
          selection: { entity_type_id: 'product', ids: ['one'] }
        })
      );
      return { id, number };
    };

    const save = (id: string, revision: number, update: Parameters<typeof saveRelease>[2]) =>
      db.core.transaction(tx => saveRelease(tx, { id, workspace_id: 'default', revision }, update));

    beforeEach(async () => {
      ({ db, dispose } = await create());
      for (const code of ['web', 'app']) {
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
          created_at: at
        });
      }
    });

    afterEach(() => dispose());

    it('numbers the releases of a workspace, also those made at once', async () => {
      const made = await Promise.all([newRelease(), newRelease(), newRelease()]);
      expect(made.map(release => release.number).sort()).toEqual([1, 2, 3]);
      // Without a channel there is nothing to show
      expect(await db.releases.listReleases('default', { offset: 0, limit: 10 })).toEqual([]);
      for (const { id } of made) {
        await db.releases.addPart('default', id, {
          id: randomUUID(),
          channel_code: 'web',
          locale: ''
        });
      }
      const page = await db.releases.listReleases('default', { offset: 1, limit: 1 });
      expect(page).toMatchObject([{ number: 2, name: 'Launch', revision: 0, created_at: at }]);
    });

    it('keeps what a release changes on its targets, by product', async () => {
      const { id } = await newRelease();
      const [web, app] = [randomUUID(), randomUUID()];
      const data = newPlan(options, 'product');
      const change = (product_id: string, entity_id = product_id) => ({
        target_id: 'target',
        product_id,
        entity_id,
        kind: 'changed' as const,
        fields: [{ field: 'name', before: null, after: ['x', { y: 1 }] }]
      });
      await save(id, 0, {
        due: null,
        added: [
          { id: web, channel_code: 'web', locale: '' },
          { id: app, channel_code: 'app', locale: '' }
        ],
        parts: [
          { id: web, update: { data, changes: [change('a', 'a-1'), change('b')] } },
          { id: app, update: { data, changes: [change('b'), change('c')] } }
        ]
      });
      const list = (offset: number, limit: number) =>
        db.releases.listChanges(id, { offset, limit });
      expect(await db.releases.countChanged([id, 'gone'])).toEqual(new Map([[id, 3]]));
      expect(await list(0, 2)).toEqual([
        { release_id: web, ...change('a', 'a-1') },
        { release_id: app, ...change('b') },
        { release_id: web, ...change('b') }
      ]);
      expect(await list(2, 2)).toEqual([{ release_id: app, ...change('c') }]);

      // Left out they stay, and given they replace what was there
      await save(id, 1, { due: null, parts: [{ id: web, update: { data } }] });
      expect(await db.releases.countChanged([id])).toEqual(new Map([[id, 3]]));
      await save(id, 2, { due: null, parts: [{ id: web, update: { data, changes: [] } }] });
      await save(id, 3, { due: null, removed: [app], parts: [] });
      expect(await list(0, 10)).toEqual([]);

      const page = { offset: 0, limit: 10 };
      expect(await db.releases.listReleases('default', { ...page, channel: 'web' })).toMatchObject([
        { id }
      ]);
      expect(await db.releases.listReleases('default', { ...page, channel: 'app' })).toEqual([]);
    });

    it('tells which release a rollback undoes', async () => {
      const source = await newRelease();
      const undo = await newRelease();
      const [sent, undone] = [randomUUID(), randomUUID()];
      const part = { channel_code: 'web', locale: '' };
      await save(source.id, 0, { due: null, parts: [], added: [{ ...part, id: sent }] });
      await save(undo.id, 0, {
        due: null,
        parts: [],
        added: [{ ...part, id: undone, rollback_source_id: sent }]
      });
      expect(await db.releases.listParts('default', [undo.id])).toMatchObject([
        { id: undone, rollback_release_id: source.id, rollback_release_number: source.number }
      ]);
      expect(await db.releases.getSummary('default', 'web', sent)).toMatchObject({
        rollback_release_id: null,
        rollback_release_number: null
      });
    });

    it('finds what releases changed by their deliveries', async () => {
      const release = await newRelease();
      const id = randomUUID();
      await save(release.id, 0, {
        due: null,
        parts: [],
        added: [{ id, channel_code: 'web', locale: '' }]
      });
      const receipt = (run_id: string) => ({
        run_id,
        target_id: 'target',
        release_id: id,
        finished_at: at.toISOString(),
        epoch: '',
        destination: '',
        rows: [{ product_id: 'one', entity_id: 'one', before: null, after: null }]
      });
      for (const run of ['a', 'b', 'c']) await db.releases.storeReceipt(receipt(run));
      expect(await db.releases.listReceiptsOfRuns(['c', 'a', 'gone'])).toEqual([
        receipt('a'),
        receipt('c')
      ]);
      expect(await db.releases.listReceiptsOfRuns([])).toEqual([]);
    });

    it('changes its parts together, and only from the latest revision', async () => {
      const { id } = await newRelease();
      const [web, app] = [randomUUID(), randomUUID()];
      const data = newPlan(options, 'product');
      const part = (one: string, state: typeof data.state) => ({
        id: one,
        update: { data: { ...data, state } }
      });
      const added = [
        { id: web, channel_code: 'web', locale: '' },
        { id: app, channel_code: 'app', locale: '' }
      ];
      expect(
        await save(id, 0, { due: at, added, parts: [part(web, 'checking'), part(app, 'checking')] })
      ).toBe(true);
      expect(await db.releases.listParts('default', [id])).toMatchObject([
        { id: app, release_id: id, release_number: 1, release_parts: 2, publication_revision: 1 },
        { id: web, release_id: id, release_number: 1, release_parts: 2, publication_revision: 1 }
      ]);
      expect(await db.releases.dueReleases(at, 10)).toEqual([{ workspace_id: 'default', id }]);

      expect(await save(id, 0, { due: null, parts: [part(web, 'cancelled')] })).toBe(false);
      expect((await db.releases.getSummary('default', 'web', web))?.publication).toContain(
        'checking'
      );
      const selection = { entity_type_id: 'product', ids: ['two'] };
      expect(
        await save(id, 1, { due: null, selection, removed: [app], parts: [part(web, 'scheduled')] })
      ).toBe(true);
      expect(await db.releases.getRelease('default', id)).toMatchObject({ revision: 2, selection });
      expect(await db.releases.listParts('default', [id])).toMatchObject([
        { id: web, release_parts: 1, publication_revision: 2 }
      ]);
      expect(await db.releases.getRequest('default', web)).toMatchObject({
        release_id: id,
        selection
      });
      expect(await db.releases.unsentPublications('default', 'web')).toEqual([
        { id: web, release_id: id, name: 'Launch', targets: ['target'] }
      ]);
      expect(await db.releases.getRelease('other', id)).toBeNull();
    });
  });
}

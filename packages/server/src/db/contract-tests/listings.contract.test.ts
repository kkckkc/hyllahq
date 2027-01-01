import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-01-02T12:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`listings (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    const entity = (id: string, parent: string | null = null) => ({
      id,
      workspace_id: 'default',
      entity_type_id: 'type',
      family_id: 'family',
      parent_id: parent,
      variant_definition_id: null,
      axis_key: null,
      status: 'active' as const,
      created_at: now,
      updated_at: now
    });
    const sent = (id: string, root = id, history_sequence: number | null = null) => ({
      entity_id: id,
      root_id: root,
      history_sequence,
      row: { entity_id: id, level: 0, values: { name: id } }
    });
    const archive = (id: string, parent: string | null = null, at = now) =>
      db.entities.updateEntity({ ...entity(id, parent), status: 'archived', updated_at: at });

    beforeEach(async () => {
      ({ db, dispose } = await create());
      await db.entities.createEntityType({
        id: 'type',
        workspace_id: 'default',
        code: 'product',
        plugin: null,
        label: 'Product',
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      await db.entities.createFamily({
        id: 'family',
        workspace_id: 'default',
        entity_type_id: 'type',
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      await db.entities.createEntity(entity('root'));
      await db.entities.createEntity(entity('variant', 'root'));
      await db.entities.createEntity(entity('other'));
    });

    afterEach(() => dispose());

    it('lists what a target holds until it is delisted', async () => {
      const target = randomUUID();
      await db.listings.record(
        'default',
        target,
        [sent('variant', 'root'), sent('other')],
        'run',
        null,
        now
      );
      await db.listings.delist(target, ['other'], later);

      expect(await db.listings.listed(target)).toMatchObject([
        { entity_id: 'variant', root_id: 'root', row: { values: { name: 'variant' } } }
      ]);
      expect(await db.listings.listed(target, ['root'])).toHaveLength(1);
      expect(await db.listings.listed(target, ['other'])).toEqual([]);
      expect(await db.listings.listed(target, [])).toEqual([]);
      expect(await db.listings.listingsOf('default', ['root', 'other'])).toMatchObject([
        { entity_id: 'other', delisted_at: later },
        { entity_id: 'variant', delisted_at: null }
      ]);

      await db.listings.record('default', target, [sent('other')], 'next', 'release', later);
      expect(await db.listings.listed(target)).toMatchObject([
        { entity_id: 'other', release_id: 'release' },
        { entity_id: 'variant', release_id: null }
      ]);
    });

    it('lists the links of what a target holds', async () => {
      const target = randomUUID();
      const links = { part: [{ id: 'other', name: 'Other' }] };
      const { row, ...variant } = sent('variant', 'root');
      const rows = [{ ...variant, row: { ...row, links } }, sent('other')];
      await db.listings.record('default', target, rows, 'run', null, now);
      expect(await db.listings.listedLinks(target)).toEqual([
        { entity_id: 'variant', root_id: 'root', links }
      ]);
      await db.listings.delist(target, ['variant'], later);
      expect(await db.listings.listedLinks(target)).toEqual([]);
    });

    it('lists the assets of everything a target holds', async () => {
      const target = randomUUID();
      const assets = [
        { id: 'photo', kind: 'image' as const, role: 'main', order: 1, name: 'Photo', alt: 'Chair' }
      ];
      const { row, ...variant } = sent('variant', 'root');
      const { row: bare, ...without } = sent('without');
      const rows = [
        { ...variant, row: { ...row, assets } },
        { ...without, row: { ...bare, assets: [] } },
        sent('other')
      ];
      await db.listings.record('default', target, rows, 'run', null, now);
      expect(await db.listings.listedAssets(target)).toEqual([
        { entity_id: 'other', root_id: 'other', assets: null },
        { entity_id: 'variant', root_id: 'root', assets },
        { entity_id: 'without', root_id: 'without', assets: [] }
      ]);
      await db.listings.delist(target, ['other', 'variant', 'without'], later);
      expect(await db.listings.listedAssets(target)).toEqual([]);
    });

    it('keeps the history position of what was sent last', async () => {
      const target = randomUUID();
      const record = (position: number | null) =>
        db.listings.record('default', target, [sent('other', 'other', position)], 'run', null, now);
      for (const position of [4, 9, null]) {
        await record(position);
        expect(await db.listings.listed(target)).toMatchObject([{ history_sequence: position }]);
      }
    });

    it('takes off what is marked for removal, and keeps the layout records were sent in', async () => {
      const target = randomUUID();
      // More than are written at a time
      const many = Array.from({ length: 1201 }, (_, index) => sent(`many-${index}`));
      const rows = [{ ...sent('variant', 'root'), layout: 'csv' }, sent('other'), ...many];
      await db.listings.record('default', target, rows, 'run', null, now);
      const listed = await db.listings.listed(target);
      expect(listed).toHaveLength(1203);
      expect(listed.find(item => item.entity_id === 'variant')?.layout).toBe('csv');
      expect(listed.find(item => item.entity_id === 'other')?.layout).toBeNull();

      await db.listings.delist(
        target,
        many.map(item => item.entity_id),
        now
      );
      await db.listings.markForRemoval(target, ['variant']);
      const pending = async () =>
        (await db.listings.pending('default', target)).map(item => item.entity_id);
      expect(await pending()).toEqual(['variant']);
      await db.listings.record('default', target, [sent('variant', 'root')], 'next', null, later);
      expect(await pending()).toEqual([]);
    });

    it('changes the layout of what was sent in it', async () => {
      const target = randomUUID();
      const rows = [
        { ...sent('a', 'a'), layout: 'old' },
        { ...sent('b', 'b'), layout: 'older' }
      ];
      await db.listings.record('default', target, rows, 'run', null, now);
      await db.listings.changeLayout(target, 'old', 'new');
      const listed = await db.listings.listed(target);
      expect(listed.map(item => [item.entity_id, item.layout]).toSorted()).toEqual([
        ['a', 'new'],
        ['b', 'older']
      ]);
      await db.listings.changeLayout(target, 'new', null);
      expect((await db.listings.listed(target)).map(item => item.layout).toSorted()).toEqual([
        null,
        'older'
      ]);
    });

    it('has pending what is archived, below an archived record, or gone', async () => {
      const target = randomUUID();
      await db.listings.record(
        'default',
        target,
        [sent('variant', 'root'), sent('other'), sent('merged')],
        'run',
        null,
        now
      );
      const pending = async () =>
        (await db.listings.pending('default', target)).map(item => item.entity_id);
      expect(await pending()).toEqual(['merged']);

      await archive('root');
      expect(await pending()).toEqual(['merged', 'variant']);
    });

    it('has pending what no longer matches, until it is sent again or everything matches', async () => {
      const target = randomUUID();
      const rows = [sent('variant', 'root'), sent('other')];
      await db.listings.record('default', target, rows, 'run', null, now);
      const pending = async () =>
        (await db.listings.pending('default', target)).map(item => item.entity_id);
      await db.listings.markUnmatched(target, ['root']);
      expect(await pending()).toEqual(['other']);
      await db.listings.markUnmatched(target, ['other']);
      expect(await pending()).toEqual(['variant']);
      await db.listings.markUnmatched(target, null);
      expect(await pending()).toEqual([]);
      await db.listings.markUnmatched(target, []);
      await db.listings.record('default', target, rows.slice(0, 1), 'run', null, later);
      expect(await pending()).toEqual(['other']);
      expect(await db.listings.pending('default', randomUUID())).toEqual([]);
    });

    it('keeps when a record was archived for as long as it is', async () => {
      await archive('other');
      await db.listings.setArchiveDetails('default', 'other', {
        archived_by: 'user',
        reason: 'seasonal',
        note: 'Sold out',
        redirect_url: 'https://example.com'
      });
      await archive('other', null, later);
      expect(await db.listings.getArchives('default', ['other', 'root'])).toEqual([
        {
          entity_id: 'other',
          archived_at: now,
          archived_by: 'user',
          reason: 'seasonal',
          note: 'Sold out',
          redirect_url: 'https://example.com'
        }
      ]);

      await db.entities.updateEntity(entity('other'));
      expect(await db.listings.getArchives('default', ['other'])).toEqual([]);
    });

    it('keeps how long archived records stay', async () => {
      expect(await db.listings.getDeleteAfterMonths('default')).toBe(12);
      await db.listings.setDeleteAfterMonths('default', 3);
      await db.listings.setDeleteAfterMonths('default', 0);
      expect(await db.listings.getDeleteAfterMonths('default')).toBe(0);
      expect(await db.listings.possiblyReleased('default', ['root'])).toEqual([]);
    });

    it('finds nothing open for records without reviews or translations', async () => {
      expect(await db.changeRequests.listOpen('default', ['root'])).toEqual([]);
      expect(await db.translations.countSentItems('default', ['root'])).toBe(0);
      await db.translations.cancelSentItems('default', ['root']);
    });
  });
}

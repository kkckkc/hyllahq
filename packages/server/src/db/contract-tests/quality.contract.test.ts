import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-01-01T13:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`quality (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let typeId: string;
    let first: string;
    let second: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      typeId = randomUUID();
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
      const entity = async () => {
        const id = randomUUID();
        await db.entities.createEntity({
          id,
          workspace_id: 'default',
          entity_type_id: typeId,
          family_id: familyId,
          parent_id: null,
          variant_definition_id: null,
          axis_key: null,
          status: 'active',
          created_at: now,
          updated_at: now
        });
        return id;
      };
      first = await entity();
      second = await entity();
    });

    afterEach(() => dispose());

    const criterion = () => ({
      id: randomUUID(),
      workspace_id: 'default',
      entity_type_id: typeId,
      kind: 'spelling' as const,
      channel: '',
      weight: 2,
      config: { attribute_ids: [] },
      created_at: now
    });

    const row = (score: number | null) => ({
      channel: 'web',
      locale: 'en',
      score,
      criteria: [],
      spelling: [{ attribute_id: 'a', words: [{ word: 'teh', suggestions: ['the'] }] }]
    });

    it('stores criteria', async () => {
      const added = criterion();
      await db.quality.createCriterion(added);
      await db.quality.updateCriterion({ ...added, weight: 5 });
      expect(await db.quality.listCriteria('default', typeId)).toEqual([{ ...added, weight: 5 }]);
      expect(await db.quality.getCriterion('default', added.id)).toMatchObject({ weight: 5 });
      await db.quality.deleteCriterion('default', added.id);
      expect(await db.quality.listCriteria('default')).toEqual([]);
    });

    it('totals the scores and lists the lowest', async () => {
      await db.quality.replaceScores('default', first, [row(50)]);
      await db.quality.replaceScores('default', second, [row(100)]);
      expect(await db.quality.listScores('default', first)).toEqual([row(50)]);
      expect(await db.quality.overview('default', { entity_type_id: typeId })).toEqual([
        { channel: 'web', locale: 'en', entities: 2, below: 1, total: 150 }
      ]);
      expect(await db.quality.overview('default', { in_catalogs: ['none'] })).toEqual([]);
      expect(
        await db.quality.lowest('default', { channel: 'web', locale: 'en', limit: 5 })
      ).toEqual([{ entity_id: first, entity_type_id: typeId, score: 50 }]);
      await db.quality.replaceScores('default', first, [row(null)]);
      expect((await db.quality.overview('default', {}))[0]).toMatchObject({ entities: 1 });
      await db.quality.deleteScoresOfType('default', typeId);
      expect(await db.quality.listScores('default', first)).toEqual([]);
    });

    it('marks only entities whose type has criteria', async () => {
      await db.quality.markStale('default', {}, 'a', now);
      expect(await db.quality.isStale('default', first)).toBe(false);
      await db.quality.createCriterion(criterion());
      await db.quality.markStale('default', { entityIds: [first] }, 'a', now);
      expect(await db.quality.isStale('default', first)).toBe(true);
      expect(await db.quality.isStale('default', second)).toBe(false);
    });

    it('keeps a mark renewed while it was claimed', async () => {
      await db.quality.createCriterion(criterion());
      await db.quality.markStale('default', { entityIds: [first] }, 'a', now);
      const claim = () => db.core.transaction(tx => tx.quality.claimStale(now, later, 10, 'c1'));
      const [claimed] = await claim();
      expect(claimed).toEqual({
        workspace_id: 'default',
        entity_id: first,
        token: 'a',
        claim: 'c1',
        attempts: 0
      });
      expect(await claim()).toEqual([]);
      await db.quality.markStale('default', { entityTypeId: typeId }, 'b', now);
      await db.quality.clearStale(claimed!);
      expect(await db.quality.isStale('default', first)).toBe(true);
    });

    it('tells a claim that was overtaken', async () => {
      await db.quality.createCriterion(criterion());
      await db.quality.markStale('default', { entityIds: [first] }, 'a', now);
      const claim = (at: Date, id: string) =>
        db.core.transaction(tx => tx.quality.claimStale(at, later, 10, id));
      const holds = (stale: Parameters<typeof db.quality.holdsStale>[0]) =>
        db.core.transaction(tx => tx.quality.holdsStale(stale));
      const [outdated] = await claim(now, 'c1');
      expect(await holds(outdated!)).toBe(true);

      // The lease runs out and another takes the same mark
      const [current] = await claim(later, 'c2');
      expect(current).toMatchObject({ token: 'a', claim: 'c2' });
      expect(await holds(outdated!)).toBe(false);
      expect(await holds(current!)).toBe(true);
      await db.quality.retryStale(outdated!, now);
      expect(await claim(now, 'c3')).toEqual([]);
      await db.quality.clearStale(outdated!);
      expect(await db.quality.isStale('default', first)).toBe(true);

      await db.quality.markStale('default', { entityIds: [first] }, 'b', now);
      expect(await holds(current!)).toBe(false);
      const [renewed] = await claim(now, 'c4');
      await db.quality.clearStale(renewed!);
      expect(await holds(renewed!)).toBe(false);

      await db.quality.markStale('default', { entityIds: [first] }, 'c', now);
      const [removed] = await claim(now, 'c5');
      await db.quality.deleteScoresOfType('default', typeId);
      expect(await holds(removed!)).toBe(false);
    });

    it('removes the scores and marks of a deleted entity', async () => {
      await db.quality.createCriterion(criterion());
      await db.quality.replaceScores('default', first, [row(10)]);
      await db.quality.markStale('default', {}, 'a', now);
      await db.core.transaction(tx => tx.entities.deleteEntity('default', first));
      expect(await db.quality.listScores('default', first)).toEqual([]);
      expect(await db.quality.isStale('default', first)).toBe(false);
    });

    it('caches spell results and purges old ones', async () => {
      const key = { workspaceId: 'default', checker: 'x', locale: 'en', textHash: 'h' };
      expect(await db.quality.getSpellResult(key)).toBeNull();
      await db.quality.saveSpellResult(key, [], now);
      expect(await db.quality.getSpellResult(key)).toEqual([]);
      expect(await db.quality.deleteSpellResultsBefore(later)).toBe(1);
    });

    it('ignores a word once per locale, whatever its case', async () => {
      const word = {
        id: randomUUID(),
        workspace_id: 'default',
        locale: '',
        word: 'Hylla',
        created_at: now
      };
      await db.quality.addIgnoredWord(word);
      await expect(
        db.quality.addIgnoredWord({ ...word, id: randomUUID(), word: 'hylla' })
      ).rejects.toMatchObject({ code: 'unique' });
      expect(await db.quality.listIgnoredWords('default')).toEqual([word]);
      expect(await db.quality.deleteIgnoredWord('default', word.id)).toBe(true);
    });
  });
}

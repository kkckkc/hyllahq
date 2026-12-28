import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  RecurringDefinitionDb,
  RecurringRunDb
} from '../../domain/recurring/db/recurringDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`recurring repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      for (const id of ['one', 'two']) {
        await db.workspacePublications.createPublication({
          id,
          workspace_id: 'default',
          target_workspace_id: `shop-${id}`,
          name: 'Franchise',
          selections: [],
          excluded_ids: [],
          withdraw_unmatched: false,
          status: 'offered',
          auto_apply: false,
          created_by: 'anna',
          accepted_by: null,
          mappings: { category_trees: [], channels: [], catalogs: [] },
          created_at: at(0),
          updated_at: at(0)
        });
      }
    });

    afterEach(() => dispose());

    const definition = (overrides: Partial<RecurringDefinitionDb> = {}): RecurringDefinitionDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      publication_id: 'one',
      run_unchanged: false,
      owner_id: 'anna',
      pause_reason: null,
      created_at: at(0),
      updated_at: at(0),
      ...overrides
    });

    const run = (definitionId: string, minute: number, more: Partial<RecurringRunDb> = {}) =>
      ({
        id: randomUUID(),
        definition_id: definitionId,
        job_run_id: randomUUID(),
        outcome: 'skipped',
        reason: 'unchanged',
        version_number: null,
        matched: 3,
        sent: null,
        created_at: at(minute),
        ...more
      }) satisfies RecurringRunDb;

    it('keeps when publications are repeated until they go', async () => {
      const first = definition();
      const second = definition({ publication_id: 'two', created_at: at(1) });
      await db.recurring.createDefinition(first);
      await db.recurring.createDefinition(second);
      await expect(
        db.recurring.createDefinition({ ...second, id: randomUUID() })
      ).rejects.toMatchObject({ code: 'unique' });

      expect(await db.recurring.listDefinitions('default', {})).toEqual([first, second]);
      expect(await db.recurring.listDefinitions('default', { publicationId: 'two' })).toEqual([
        second
      ]);

      const changed: RecurringDefinitionDb = {
        ...first,
        run_unchanged: true,
        owner_id: 'bo',
        pause_reason: 'owner_access',
        updated_at: at(2)
      };
      await db.recurring.updateDefinition(changed);
      expect(await db.recurring.getDefinition(first.id)).toEqual(changed);
      expect(
        await db.core.transaction(tx => tx.recurring.getDefinitionForUpdate(first.id))
      ).toEqual(changed);
      await db.recurring.deleteDefinition(first.id);
      await db.workspacePublications.deletePublication('two');
      expect(await db.recurring.listDefinitions('default', {})).toEqual([]);
    });

    it('records each job run once, and lists and prunes runs', async () => {
      const { id } = definition();
      await db.recurring.createDefinition(definition({ id }));
      const old = run(id, 1);
      const sent = run(id, 2, { outcome: 'published', reason: null, version_number: 1, sent: 3 });
      const late = run(id, 4);
      for (const one of [old, sent, late]) {
        expect(await db.recurring.createRun(one)).toBe(true);
      }
      expect(await db.recurring.createRun({ ...old, id: randomUUID() })).toBe(false);

      expect(await db.recurring.getRunByJob(old.job_run_id)).toEqual(old);
      expect(await db.recurring.listRuns(id, 2, 1)).toEqual({ items: [sent, old], total: 3 });

      expect(await db.recurring.deleteRunsBefore(at(3))).toBe(2);
      expect((await db.recurring.listRuns(id, 9, 0)).items).toEqual([late]);
    });
  });
}

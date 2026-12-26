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
      await db.locales.createChannel({
        workspace_id: 'default',
        code: 'web',
        label: 'Web',
        locale_codes: [],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: at(0)
      });
    });

    afterEach(() => dispose());

    const definition = (overrides: Partial<RecurringDefinitionDb> = {}): RecurringDefinitionDb =>
      ({
        id: randomUUID(),
        workspace_id: 'default',
        channel_code: 'web',
        name: 'Daily',
        locale: '',
        selection: {
          entity_type_id: 'type',
          record_filter: { match: 'all', conditions: [{ field: 'text', text: 'shirt' }] },
          ready: false
        },
        targets: ['a', 'b'],
        publication_id: null,
        run_unchanged: false,
        owner_id: 'anna',
        pause_reason: null,
        created_at: at(0),
        updated_at: at(0),
        ...overrides
      }) as RecurringDefinitionDb;

    const run = (definitionId: string, minute: number, more: Partial<RecurringRunDb> = {}) =>
      ({
        id: randomUUID(),
        definition_id: definitionId,
        job_run_id: randomUUID(),
        outcome: 'skipped',
        reason: 'unchanged',
        release_id: null,
        version_number: null,
        matched: 3,
        sent: null,
        held_back: 1,
        content_hash: null,
        created_at: at(minute),
        ...more
      }) satisfies RecurringRunDb;

    const release = async (id: string, published: boolean) => {
      await db.releases.create({
        id,
        workspace_id: 'default',
        channel_code: 'web',
        locale: '',
        name: 'Daily',
        created_by: 'anna',
        token_id: null,
        created_at: at(0),
        job_run_id: null,
        selection: {
          entity_type_id: 'type',
          record_filter: { match: 'all', conditions: [] },
          ready: false
        }
      });
      if (published) await db.releases.markPublished(id, at(1));
      return id;
    };

    it('keeps definitions of releases and publications', async () => {
      await db.workspacePublications.createPublication({
        id: 'publication',
        workspace_id: 'default',
        target_workspace_id: 'shop',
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
      const daily = definition();
      const none = { channel_code: null, name: null, locale: null, selection: null, targets: null };
      const shop = definition({
        ...none,
        publication_id: 'publication',
        created_at: at(1)
      } as Partial<RecurringDefinitionDb>);
      await db.recurring.createDefinition(daily);
      await db.recurring.createDefinition(shop);
      await expect(
        db.recurring.createDefinition({ ...shop, id: randomUUID() })
      ).rejects.toMatchObject({ code: 'unique' });

      expect(await db.recurring.listDefinitions('default', {})).toEqual([daily, shop]);
      expect(await db.recurring.listDefinitions('default', { channel: 'web' })).toEqual([daily]);
      expect(
        await db.recurring.listDefinitions('default', { publicationId: 'publication' })
      ).toEqual([shop]);

      const changed = {
        ...daily,
        name: 'Nightly',
        targets: ['c'],
        run_unchanged: true,
        owner_id: 'bo',
        pause_reason: 'owner_access',
        updated_at: at(2)
      } as RecurringDefinitionDb;
      await db.recurring.updateDefinition(changed);
      expect(await db.recurring.getDefinition(daily.id)).toEqual(changed);
      expect(
        await db.core.transaction(tx => tx.recurring.getDefinitionForUpdate(daily.id))
      ).toEqual(changed);
      await db.recurring.deleteDefinition(daily.id);
      await db.workspacePublications.deletePublication('publication');
      expect(await db.recurring.listDefinitions('default', {})).toEqual([]);
    });

    it('records each job run once, and lists and prunes runs', async () => {
      const { id } = definition();
      await db.recurring.createDefinition(definition({ id }));
      const old = run(id, 1);
      const sent = run(id, 2, {
        outcome: 'released',
        reason: null,
        release_id: await release('sent', true),
        content_hash: 'x'
      });
      const waiting = run(id, 3, {
        outcome: 'released',
        reason: null,
        release_id: await release('waiting', false)
      });
      const late = run(id, 4);
      for (const one of [old, sent, waiting, late]) {
        expect(await db.recurring.createRun(one)).toBe(true);
      }
      expect(await db.recurring.createRun({ ...old, id: randomUUID() })).toBe(false);

      expect(await db.recurring.getRunByJob(old.job_run_id)).toEqual(old);
      expect(await db.recurring.getRunByRelease('sent')).toEqual(sent);
      expect(await db.recurring.latestRelease(id)).toEqual(waiting);
      expect(await db.recurring.latestRelease(id, true)).toEqual(sent);
      expect(await db.recurring.listRuns(id, 2, 1)).toEqual({ items: [waiting, sent], total: 4 });

      expect(await db.recurring.deleteRunsBefore(at(9))).toBe(2);
      expect((await db.recurring.listRuns(id, 9, 0)).items).toEqual([waiting, sent]);
    });
  });
}

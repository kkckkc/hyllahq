import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChannelRejectionDb } from '../../domain/rejections/db/rejectionsDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`rejections repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let typeId: string;
    let familyId: string;
    let first: string;
    let second: string;

    const record = async () => {
      const id = randomUUID();
      await db.entities.createEntity({
        id,
        workspace_id: 'default',
        entity_type_id: typeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: at(0),
        updated_at: at(0)
      });
      return id;
    };

    const rejection = (overrides: Partial<ChannelRejectionDb> = {}): ChannelRejectionDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      channel_code: 'web',
      entity_id: first,
      locale: '',
      field: null,
      code: null,
      reason: 'Refused',
      created_at: at(1),
      ...overrides
    });

    beforeEach(async () => {
      ({ db, dispose } = await create());
      typeId = randomUUID();
      await db.entities.createEntityType({
        id: typeId,
        workspace_id: 'default',
        code: 'product',
        label: 'Product',
        plugin: null,
        sort_order: 0,
        created_at: at(0),
        updated_at: at(0)
      });
      familyId = randomUUID();
      await db.entities.createFamily({
        id: familyId,
        workspace_id: 'default',
        entity_type_id: typeId,
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0,
        created_at: at(0),
        updated_at: at(0)
      });
      for (const code of ['web', 'print']) {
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
          created_at: at(0)
        });
      }
      first = await record();
      second = await record();
    });

    afterEach(() => dispose());

    it('lists the rejections of records, oldest first, for one channel or all', async () => {
      const late = rejection({ created_at: at(5), field: 'gtin', code: 'E1', locale: 'de_DE' });
      const early = rejection({ created_at: at(2), channel_code: 'print' });
      const other = rejection({ entity_id: second });
      await db.rejections.createRejections([late, early, other]);

      expect(await db.rejections.listRejections('default', [first])).toEqual([early, late]);
      expect(await db.rejections.listRejections('default', [first], 'web')).toEqual([late]);
      expect(
        (await db.rejections.listRejections('default', [first, second], 'web')).map(r => r.id)
      ).toEqual([other.id, late.id]);
      expect(await db.rejections.listRejections('default', [])).toEqual([]);
    });

    it('clears the rejections of a channel for some records', async () => {
      // The survivors share a timestamp and sort by id in reverse insertion order.
      const keptForPrint = rejection({
        id: '20000000-0000-4000-8000-000000000000',
        channel_code: 'print'
      });
      const keptForOtherRecord = rejection({
        id: '10000000-0000-4000-8000-000000000000',
        entity_id: second
      });
      await db.rejections.createRejections([
        rejection(),
        rejection(),
        keptForPrint,
        keptForOtherRecord
      ]);
      expect(await db.rejections.clearRejections('default', 'web', [first])).toBe(2);
      expect(await db.rejections.clearRejections('default', 'web', [])).toBe(0);
      const left = await db.rejections.listRejections('default', [first, second]);
      expect(left).toHaveLength(2);
      expect(left).toEqual(expect.arrayContaining([keptForPrint, keptForOtherRecord]));
    });

    it('deletes one rejection', async () => {
      const kept = rejection();
      const removed = rejection();
      await db.rejections.createRejections([kept, removed]);
      expect(await db.rejections.deleteRejection('default', removed.id)).toBe(true);
      expect(await db.rejections.deleteRejection('default', removed.id)).toBe(false);
      expect(await db.rejections.listRejections('default', [first])).toEqual([kept]);
    });

    it('goes with its record and its channel', async () => {
      await db.rejections.createRejections([
        rejection(),
        rejection({ channel_code: 'print' }),
        rejection({ entity_id: second })
      ]);
      await db.entities.deleteEntity('default', second);
      await db.locales.deleteChannel('default', 'print');
      const left = await db.rejections.listRejections('default', [first, second]);
      expect(left.map(r => [r.entity_id, r.channel_code])).toEqual([[first, 'web']]);
    });
  });
}

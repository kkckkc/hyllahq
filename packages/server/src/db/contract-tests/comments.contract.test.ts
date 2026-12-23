import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CommentDb, CommentThreadDb } from '../../domain/comments/db/commentsDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`comments repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let first: string;
    let second: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      const typeId = randomUUID();
      const familyId = randomUUID();
      const stamps = { created_at: at(0), updated_at: at(0) };
      await db.entities.createEntityType({
        id: typeId,
        workspace_id: 'default',
        code: 'product',
        label: 'Product',
        plugin: null,
        sort_order: 0,
        ...stamps
      });
      await db.entities.createFamily({
        id: familyId,
        workspace_id: 'default',
        entity_type_id: typeId,
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0,
        ...stamps
      });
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
          ...stamps
        });
        return id;
      };
      first = await record();
      second = await record();
    });

    afterEach(() => dispose());

    const thread = (entityId: string, minute: number): CommentThreadDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      entity_id: entityId,
      attribute_id: null,
      locale: '',
      catalog: '',
      channel: '',
      created_by: null,
      value_snapshot: null,
      value_version: null,
      resolved_by: null,
      resolved_at: null,
      created_at: at(minute),
      updated_at: at(minute)
    });

    const comment = (threadId: string, minute: number): CommentDb => ({
      id: randomUUID(),
      thread_id: threadId,
      author: null,
      body: 'Hello',
      mentions: ['a', 'b'],
      created_at: at(minute)
    });

    it('keeps the threads of a record and their comments, oldest first', async () => {
      const older = thread(first, 1);
      const newer = {
        ...thread(first, 2),
        attribute_id: 'attr',
        locale: 'en',
        catalog: '',
        channel: 'web',
        value_snapshot: { value: { text: 'Old' }, source: 'ui', entity_id: first },
        value_version: 7
      };
      await db.comments.insertThread(newer);
      await db.comments.insertThread(older);
      const reply = comment(older.id, 4);
      const opening = comment(older.id, 3);
      await db.comments.insertComment(reply);
      await db.comments.insertComment(opening);

      expect(await db.comments.listThreads('default', first)).toEqual([older, newer]);
      expect(await db.comments.listThreads('default', second)).toEqual([]);
      expect(await db.comments.listThreadsForEntities('default', [first, second])).toEqual([
        older,
        newer
      ]);
      expect(await db.comments.listThreadsForEntities('default', [second])).toEqual([]);
      expect(await db.comments.listThreadsForEntities('default', [])).toEqual([]);
      expect(await db.comments.listComments([older.id, newer.id])).toEqual([opening, reply]);
      expect(await db.comments.listComments([])).toEqual([]);
    });

    it('saves that a thread was resolved', async () => {
      const open = thread(first, 1);
      await db.comments.insertThread(open);
      const resolved = { ...open, resolved_at: at(5), updated_at: at(5) };
      await db.comments.updateThread(resolved);
      expect(await db.comments.getThread('default', open.id)).toEqual(resolved);
      expect(await db.comments.getThread('default', randomUUID())).toBeNull();
    });

    it('moves threads to another record, and drops them with their record', async () => {
      const moved = thread(first, 1);
      await db.comments.insertThread(moved);
      await db.comments.insertComment(comment(moved.id, 2));
      await db.comments.moveThreads('default', first, second);
      expect(await db.comments.listThreads('default', second)).toEqual([
        { ...moved, entity_id: second }
      ]);

      await db.entities.deleteEntity('default', second);
      expect(await db.comments.getThread('default', moved.id)).toBeNull();
      expect(await db.comments.listComments([moved.id])).toEqual([]);
    });

    describe('followers and notification levels', () => {
      const user = async (username: string) => {
        const id = randomUUID();
        await db.auth.createUser({
          id,
          username,
          email: null,
          display_name: username,
          auth_provider: 'local',
          password_hash: null,
          is_active: true,
          is_admin: false,
          created_at: at(0),
          updated_at: at(0)
        });
        return id;
      };

      it('keeps who follows a thread, and an unfollow a comment does not undo', async () => {
        const [anna, bo] = [await user('anna'), await user('bo')];
        const open = thread(first, 1);
        await db.comments.insertThread(open);
        await db.comments.setFollowing(open.id, anna, true, at(1), true);
        await db.comments.setFollowing(open.id, bo, false, at(2), false);
        await db.comments.setFollowing(open.id, bo, true, at(3), true);
        await db.comments.setFollowing(open.id, anna, false, at(4), false);
        expect(await db.comments.listFollowers([open.id])).toEqual([
          { thread_id: open.id, user_id: anna, following: false },
          { thread_id: open.id, user_id: bo, following: false }
        ]);
        expect(await db.comments.listFollowers([])).toEqual([]);
      });

      it('keeps what each person chose per record, and drops it with the record', async () => {
        const [anna, bo] = [await user('anna'), await user('bo')];
        await db.comments.setNotificationLevel('default', first, anna, 'nothing');
        await db.comments.setNotificationLevel('default', first, bo, 'mentions');
        await db.comments.setNotificationLevel('default', first, anna, 'all');
        expect(await db.comments.listNotificationLevels('default', first)).toEqual(
          new Map([
            [anna, 'all'],
            [bo, 'mentions']
          ])
        );
        expect((await db.comments.listNotificationLevels('default', second)).size).toBe(0);
        await db.entities.deleteEntity('default', first);
        expect((await db.comments.listNotificationLevels('default', first)).size).toBe(0);
      });
    });
  });
}

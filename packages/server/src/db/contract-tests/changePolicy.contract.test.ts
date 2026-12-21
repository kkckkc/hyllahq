import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = new Date('2026-01-01T12:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`change policy (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let userId: string;
    let groupId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      userId = randomUUID();
      await db.auth.createUser({
        id: userId,
        username: 'jane',
        email: null,
        display_name: 'Jane',
        auth_provider: 'local',
        password_hash: null,
        is_active: true,
        is_admin: false,
        created_at: at,
        updated_at: at
      });
      groupId = randomUUID();
      await db.attributes.createGroup({
        id: groupId,
        workspace_id: 'default',
        code: 'pricing',
        label: 'Pricing',
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        sources: null,
        created_at: at,
        updated_at: at
      });
    });
    afterEach(() => dispose());

    it('is empty until set, and replaces the whole policy', async () => {
      expect(await db.changePolicy.getPolicy('default')).toEqual({
        role_ids: [],
        user_ids: [],
        attribute_group_ids: []
      });

      await db.changePolicy.setPolicy('default', {
        role_ids: ['editor'],
        user_ids: [userId],
        attribute_group_ids: [groupId]
      });
      expect(await db.changePolicy.getPolicy('default')).toEqual({
        role_ids: ['editor'],
        user_ids: [userId],
        attribute_group_ids: [groupId]
      });

      await db.changePolicy.setPolicy('default', {
        role_ids: [],
        user_ids: [],
        attribute_group_ids: [groupId]
      });
      expect(await db.changePolicy.getPolicy('default')).toEqual({
        role_ids: [],
        user_ids: [],
        attribute_group_ids: [groupId]
      });
    });

    it('refuses a role, user or group that does not exist', async () => {
      await expect(
        db.changePolicy.setPolicy('default', {
          role_ids: ['nope'],
          user_ids: [],
          attribute_group_ids: []
        })
      ).rejects.toMatchObject({ code: 'foreign' });
    });

    it('drops a group from the policy when the group is deleted', async () => {
      await db.changePolicy.setPolicy('default', {
        role_ids: [],
        user_ids: [],
        attribute_group_ids: [groupId]
      });
      await db.attributes.deleteGroup('default', groupId);
      expect((await db.changePolicy.getPolicy('default')).attribute_group_ids).toEqual([]);
    });
  });
}

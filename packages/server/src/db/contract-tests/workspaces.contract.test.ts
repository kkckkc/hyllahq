import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-02-01T12:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`workspace membership repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let userId: string;

    const roles = async () =>
      (await db.workspaces.listMemberRoles('default')).map(row => row.role).sort();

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
    });

    afterEach(() => dispose());

    it('replaces the roles of a user, keeping the date of the ones that stay', async () => {
      await db.workspaces.setMemberRoles('default', userId, ['viewer'], at);
      await db.workspaces.setMemberRoles('default', userId, ['viewer', 'editor'], later);

      const rows = await db.workspaces.listMemberRoles('default');
      expect(rows.map(row => [row.role, row.created_at])).toEqual([
        ['viewer', at],
        ['editor', later]
      ]);

      await db.workspaces.setMemberRoles('default', userId, ['editor'], later);
      expect(await roles()).toEqual(['editor']);
    });

    it('removes the user with an empty list', async () => {
      await db.workspaces.setMemberRoles('default', userId, ['viewer', 'editor'], at);
      await db.workspaces.setMemberRoles('default', userId, [], at);

      expect(await roles()).toEqual([]);
      expect(await db.workspaces.listUserRoles(userId)).toEqual([]);
    });

    it('lists the roles of a user across workspaces', async () => {
      await db.workspaces.setMemberRoles('default', userId, ['editor'], at);

      expect(await db.workspaces.listUserRoles(userId)).toEqual([
        { workspace_id: 'default', user_id: userId, role: 'editor', created_at: at }
      ]);
    });

    it('rejects roles for an unknown workspace or user', async () => {
      await expect(
        db.workspaces.setMemberRoles('nope', userId, ['viewer'], at)
      ).rejects.toMatchObject({ code: 'foreign' });
      await expect(
        db.workspaces.setMemberRoles('default', randomUUID(), ['viewer'], at)
      ).rejects.toMatchObject({ code: 'foreign' });
    });
  });
}

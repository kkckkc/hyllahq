import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NotificationDb } from '../../domain/notifications/db/notificationsDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`notifications repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let anna: string;
    let bo: string;

    const user = async (name: string) => {
      const id = randomUUID();
      await db.auth.createUser({
        id,
        username: `${name}_${id.slice(0, 8)}`,
        email: null,
        display_name: name,
        auth_provider: 'local',
        password_hash: null,
        is_active: true,
        is_admin: false,
        created_at: at(0),
        updated_at: at(0)
      });
      return id;
    };

    beforeEach(async () => {
      ({ db, dispose } = await create());
      await db.workspaces.createWorkspace({ id: 'hemma', name: 'Hemma', created_at: at(0) });
      anna = await user('Anna');
      bo = await user('Bo');
    });

    afterEach(() => dispose());

    const note = (overrides: Partial<NotificationDb> = {}): NotificationDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      user_id: anna,
      kind: 'asset.rights_expiring',
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: null,
      params: null,
      title: 'Rights expire',
      body: 'Soon',
      dedupe_key: randomUUID(),
      read_at: null,
      created_at: at(1),
      ...overrides
    });
    const options = { unreadOnly: false, limit: 10, offset: 0 };

    it('saves a notification once per user and dedupe key', async () => {
      expect(await db.notifications.createNotification(note({ dedupe_key: 'k' }))).toBe(true);
      expect(await db.notifications.createNotification(note({ dedupe_key: 'k' }))).toBe(false);
      expect(
        await db.notifications.createNotification(note({ dedupe_key: 'k', user_id: bo }))
      ).toBe(true);
    });

    it('keeps what a notification is about, to word it for its reader', async () => {
      const params = { type: 'asset.rights_expired', asset: 'hood.jpg', expires: '2026-12-31' };
      await db.notifications.createNotification(
        note({ params: params as NotificationDb['params'] })
      );
      const { items } = await db.notifications.listNotifications('default', anna, {
        unreadOnly: false,
        limit: 1,
        offset: 0
      });
      expect(items[0]!.params).toEqual(params);
    });

    it("lists a user's notifications newest first, with counts", async () => {
      await db.notifications.createNotification(note({ title: 'old', created_at: at(1) }));
      await db.notifications.createNotification(
        note({ title: 'read', created_at: at(2), read_at: at(3) })
      );
      await db.notifications.createNotification(note({ title: 'new', created_at: at(4) }));
      await db.notifications.createNotification(note({ title: 'bo', user_id: bo }));
      await db.notifications.createNotification(
        note({ title: 'elsewhere', workspace_id: 'hemma' })
      );

      const all = await db.notifications.listNotifications('default', anna, options);
      expect(all.items.map(item => item.title)).toEqual(['new', 'read', 'old']);
      expect(all).toMatchObject({ total: 3, unread: 2 });
      expect(all.items[1]?.read_at).toEqual(at(3));

      const unread = await db.notifications.listNotifications('default', anna, {
        ...options,
        unreadOnly: true,
        limit: 1
      });
      expect(unread.items.map(item => item.title)).toEqual(['new']);
      expect(unread).toMatchObject({ total: 2, unread: 2 });
    });

    it('marks the given or all notifications of the user read', async () => {
      const first = note();
      await db.notifications.createNotification(first);
      await db.notifications.createNotification(note());
      await db.notifications.createNotification(note({ user_id: bo }));

      expect(await db.notifications.markRead('default', anna, [first.id, 'nope'], at(5))).toBe(1);
      expect(await db.notifications.markRead('default', anna, [first.id], at(6))).toBe(0);
      expect(await db.notifications.markRead('default', anna, [], at(6))).toBe(0);
      expect(await db.notifications.markRead('default', anna, undefined, at(6))).toBe(1);
      expect((await db.notifications.listNotifications('default', anna, options)).unread).toBe(0);
      expect((await db.notifications.listNotifications('default', bo, options)).unread).toBe(1);
    });

    it('leaves out of the inbox what is not delivered to it, unless asked for', async () => {
      const hidden = note({ in_app: false });
      await db.notifications.createNotification(hidden);
      expect(await db.notifications.listNotifications('default', anna, options)).toMatchObject({
        items: [],
        total: 0,
        unread: 0
      });
      const asked = await db.notifications.listNotifications('default', anna, {
        ...options,
        selected: hidden.id
      });
      expect(asked.items.map(item => item.id)).toEqual([hidden.id]);
      expect((await db.notifications.getNotification(hidden.id))?.in_app).toBe(false);
    });

    it('lists what waits for a digest until it is cleared', async () => {
      const first = note({ digest_pending: true, created_at: at(1) });
      const second = note({ digest_pending: true, created_at: at(2) });
      await db.notifications.createNotification(second);
      await db.notifications.createNotification(first);
      await db.notifications.createNotification(note());
      await db.notifications.createNotification(note({ digest_pending: true, user_id: bo }));

      const recipients = await db.notifications.listDigestRecipients();
      expect(recipients).toHaveLength(2);
      expect(recipients).toEqual(
        expect.arrayContaining([
          { workspace_id: 'default', user_id: anna },
          { workspace_id: 'default', user_id: bo }
        ])
      );
      const waiting = await db.notifications.listDigestNotifications('default', anna);
      expect(waiting.map(item => item.id)).toEqual([first.id, second.id]);

      await db.notifications.clearDigest([]);
      await db.notifications.clearDigest([first.id, second.id]);
      expect(await db.notifications.listDigestNotifications('default', anna)).toEqual([]);
      expect(await db.notifications.listDigestRecipients()).toEqual([
        { workspace_id: 'default', user_id: bo }
      ]);
    });

    it("saves and replaces a user's preferences", async () => {
      const preference = { event: 'mentions' as const, channel: 'email' };
      await db.notifications.setPreferences('default', anna, [{ ...preference, enabled: false }]);
      await db.notifications.setPreferences('default', anna, [{ ...preference, enabled: true }]);
      expect(await db.notifications.listPreferences('default', anna)).toEqual([
        { ...preference, enabled: true }
      ]);
      expect(await db.notifications.listPreferences('default', bo)).toEqual([]);
      expect(await db.notifications.listPreferences('hemma', anna)).toEqual([]);
    });

    it('keeps a notification when its asset is deleted', async () => {
      const assetId = randomUUID();
      await db.assets.createAsset({
        id: assetId,
        workspace_id: 'default',
        kind: 'image',
        name: 'a.jpg',
        content_type: 'image/jpeg',
        size: 1,
        sha256: 'a'.repeat(64),
        file_key: randomUUID(),
        width: null,
        height: null,
        duration_ms: null,
        has_thumbnail: false,
        tags: [],
        source: 'uploaded',
        licence: 'owned',
        licence_holder: null,
        licence_note: null,
        expires_at: '2026-12-20',
        phash: null,
        duplicate_of: null,
        duplicate_kind: null,
        duplicate_dismissed: false,
        created_by: null,
        updated_by: null,
        created_at: at(0),
        updated_at: at(0)
      });
      await db.notifications.createNotification(note({ asset_id: assetId }));
      await db.assets.deleteAsset('default', assetId);

      const { items } = await db.notifications.listNotifications('default', anna, options);
      expect(items).toHaveLength(1);
      expect(items[0]?.asset_id).toBeNull();
    });
  });
}

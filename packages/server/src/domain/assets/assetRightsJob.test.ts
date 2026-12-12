import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { createAdminUser } from '../auth/createAdminUser';
import { notifyAssetRights } from './assetRightsJob';
import type { AssetDb } from './db/assetsDatabase';

const now = new Date('2026-12-12T06:00:00Z');

let db: DatabaseAdapter;
let editor: string;
let viewer: string;

const user = async (username: string, role: string) => {
  const created = await db.auth.createUser({
    id: randomUUID(),
    username,
    email: null,
    display_name: username,
    auth_provider: 'local',
    password_hash: null,
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberGrants(
    'default',
    created.id,
    [{ role_id: role, catalogs: [], locales: [], attribute_groups: [] }],
    now
  );
  return created.id;
};

const asset = async (name: string, expires_at: string | null) => {
  const row: AssetDb = {
    id: randomUUID(),
    workspace_id: 'default',
    kind: 'image',
    name,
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
    licence: 'licensed',
    licence_holder: null,
    licence_note: null,
    expires_at,
    phash: null,
    duplicate_of: null,
    duplicate_kind: null,
    duplicate_dismissed: false,
    created_by: null,
    updated_by: null,
    created_at: now,
    updated_at: now
  };
  await db.assets.createAsset(row);
  return row;
};

const inbox = async (userId: string) =>
  (
    await db.notifications.listNotifications('default', userId, {
      unreadOnly: false,
      limit: 50,
      offset: 0
    })
  ).items;

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password: 'correct horse' });
  editor = await user('editor', 'editor');
  viewer = await user('viewer', 'viewer');
});

describe('notifyAssetRights', () => {
  it('tells editors, and only editors, of assets that expire soon or just expired', async () => {
    const soon = await asset('soon.jpg', '2026-12-20');
    await asset('later.jpg', '2027-06-01');
    await asset('never.jpg', null);
    const gone = await asset('gone.jpg', '2026-12-10');
    await asset('ancient.jpg', '2026-01-01');

    const created = await notifyAssetRights(db, now);

    const items = await inbox(editor);
    expect(created).toBe(items.length);
    expect(items.map(item => [item.kind, item.asset_id, item.title]).sort()).toEqual(
      [
        ['asset.rights_expiring', soon.id, 'Rights to soon.jpg expire in 8 days'],
        ['asset.rights_expired', gone.id, 'Rights to gone.jpg expired']
      ].sort()
    );
    expect(await inbox(viewer)).toEqual([]);
  });

  it('does not tell a user twice, but does when the expiry is moved', async () => {
    const soon = await asset('soon.jpg', '2026-12-20');
    await notifyAssetRights(db, now);
    expect(await notifyAssetRights(db, new Date('2026-12-13T06:00:00Z'))).toBe(0);
    expect(await inbox(editor)).toHaveLength(1);

    await db.assets.updateAsset({
      ...(await db.assets.getAsset('default', soon.id))!,
      expires_at: '2026-12-25'
    });
    await notifyAssetRights(db, new Date('2026-12-14T06:00:00Z'));
    expect(await inbox(editor)).toHaveLength(2);
  });

  it('says today when the last day of use is today', async () => {
    await asset('today.jpg', '2026-12-12');
    await notifyAssetRights(db, now);
    expect((await inbox(editor))[0]?.title).toBe('Rights to today.jpg expire today');
  });
});

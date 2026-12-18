import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';
import { notifyDocumentRequirements } from './documentNotifications';

const now = new Date('2026-12-12T06:00:00Z');

let db: DatabaseAdapter;
let editor: string;
let viewer: string;
let record: string;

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

const document = async (expires_at: string | null) => {
  const id = randomUUID();
  await db.assets.createAsset({
    id,
    workspace_id: 'default',
    kind: 'document',
    name: 'ce.pdf',
    content_type: 'application/pdf',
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
  });
  await db.assetLinks.createLink({
    workspace_id: 'default',
    id: randomUUID(),
    entity_id: record,
    asset_id: id,
    role_code: 'certificate',
    sort_order: 0,
    created_by: null,
    created_at: now
  });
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
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password: 'correct horse' });
  editor = await user('editor', 'editor');
  viewer = await user('viewer', 'viewer');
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
    created_at: now
  });
  const typeId = randomUUID();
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
  record = randomUUID();
  await db.entities.createEntity({
    id: record,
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
  await db.requirements.setDocumentRequirements('default', 'entity_type', typeId, [
    { channel: 'web', role_code: 'certificate' }
  ]);
});

describe('notifyDocumentRequirements', () => {
  it('tells editors, and only editors, that a required document is missing, once', async () => {
    expect(await notifyDocumentRequirements(db, now)).toBe(1);
    const [item] = await inbox(editor);
    expect(item).toMatchObject({ kind: 'document.missing', entity_id: record });
    expect(await inbox(viewer)).toEqual([]);

    expect(await notifyDocumentRequirements(db, new Date('2026-12-13T06:00:00Z'))).toBe(0);
  });

  it('tells of a document that expires soon, and again when it has expired', async () => {
    await document('2026-12-20');
    await notifyDocumentRequirements(db, now);
    expect((await inbox(editor)).map(item => item.kind)).toEqual(['document.expiring']);

    await notifyDocumentRequirements(db, new Date('2026-12-21T06:00:00Z'));
    expect((await inbox(editor)).map(item => item.kind).sort()).toEqual([
      'document.expired',
      'document.expiring'
    ]);
  });

  it('says nothing when a valid document is there', async () => {
    await document('2027-06-01');
    expect(await notifyDocumentRequirements(db, now)).toBe(0);
  });

  it('only looks at active records', async () => {
    const entity = (await db.entities.getEntity('default', record))!;
    await db.entities.updateEntity({ ...entity, status: 'draft' });
    expect(await notifyDocumentRequirements(db, now)).toBe(0);
  });
});

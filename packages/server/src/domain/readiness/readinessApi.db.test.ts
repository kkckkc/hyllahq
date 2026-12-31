import type { AssetKind } from '@hyllahq/api-types/assetsContract';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from '../auth/createAdminUser';
import { everyDefaultAssetRole } from '../assets/defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let model: string;
let size: string;
let other: string;
let name: string;
let sku: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

// Values are only accepted for attributes of the family, so one base group holds them all
let allGroup: string;

const attribute = async (body: Record<string, unknown>) =>
  (
    (await (
      await call('POST', `${base}/attributes`, {
        group_ids: [allGroup],
        ...body
      })
    ).json()) as { id: string }
  ).id;

const path = (entity: string, attributeId: string, locale = '*', channel = '*') =>
  `${base}/entities/${entity}/values/${attributeId}/${locale}/*/${channel}`;

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  cookie = login.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');

  for (const [code, fallback] of [
    ['en', null],
    ['sv-SE', 'en']
  ] as const) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: fallback,
      enabled: true,
      created_at: now
    });
  }
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv-SE'],
    catalog_code: null,
    category_trees: [],
    syndication_level: 1,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });

  const typeId = randomUUID();
  const familyId = randomUUID();
  await db.entities.createEntityType({
    asset_roles: everyDefaultAssetRole(),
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
  allGroup = randomUUID();
  await db.attributes.createGroup({
    id: allGroup,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [allGroup]);
  const entity = async (parent: string | null) => {
    const id = randomUUID();
    await db.entities.createEntity({
      id,
      workspace_id: 'default',
      entity_type_id: typeId,
      family_id: familyId,
      parent_id: parent,
      variant_definition_id: null,
      axis_key: null,
      status: 'draft',
      created_at: now,
      updated_at: now
    });
    return id;
  };
  model = await entity(null);
  size = await entity(model);
  other = await entity(model);

  name = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    config: {},
    localizable: true,
    scopable: true
  });
  sku = await attribute({
    code: 'sku',
    label: 'SKU',
    type: 'text',
    config: {}
  });
});

afterEach(() => db.core.close());

type Issue = {
  severity: string;
  code: string;
  attribute_id: string | null;
  locale: string | null;
  fallback_locale: string | null;
  entity_ids: string[];
  message: string | null;
  rejection: { id: string; reason: string } | null;
  component_id: string | null;
  component_title: string | null;
};
type Readiness = {
  channel: string;
  included: boolean;
  status: string;
  level: number;
  locales: { locale: string; status: string }[];
  variants: { entity_id: string; status: string }[];
  issues: Issue[];
  passed: number;
};

const readiness = async (entity: string) => {
  const response = await call('GET', `${base}/entities/${entity}/readiness`);
  expect(response.status).toBe(200);
  const { channels } = (await response.json()) as { channels: Readiness[] };
  return channels.find(channel => channel.channel === 'web')!;
};

const requireForWeb = async (...attributeIds: string[]) => {
  const typeId = (await db.entities.getEntity('default', model))!.entity_type_id;
  await db.requirements.setRequirements(
    'default',
    'entity_type',
    typeId,
    attributeIds.map(attribute_id => ({ channel: 'web', attribute_id }))
  );
};

describe('readiness API', () => {
  it('reports a missing required value once for the variants it blocks', async () => {
    await requireForWeb(sku);
    await call('PUT', path(size, sku), { value: 'S-1' });

    const web = await readiness(model);
    expect(web.level).toBe(1);
    expect(web.status).toBe('blocked');
    expect(web.issues).toEqual([
      expect.objectContaining({
        severity: 'blocking',
        code: 'required',
        attribute_id: sku,
        locale: null,
        entity_ids: [other]
      })
    ]);
    expect(web.variants).toEqual(
      expect.arrayContaining([
        { entity_id: size, status: 'ready' },
        { entity_id: other, status: 'blocked' }
      ])
    );
    expect(web.locales).toEqual([
      { locale: 'en', status: 'blocked' },
      { locale: 'sv-SE', status: 'blocked' }
    ]);

    // From a variant, only what it is sent counts
    expect((await readiness(size)).status).toBe('ready');

    await call('PUT', path(model, sku), { value: 'M-1' });
    const ready = await readiness(model);
    expect(ready.status).toBe('ready');
    expect(ready.issues).toEqual([]);
    expect(ready.passed).toBeGreaterThan(0);
  });

  it('warns about a value that is sent from a fallback locale', async () => {
    await requireForWeb(name);
    await call('PUT', path(model, name, 'en', 'web'), { value: 'Chair' });

    const web = await readiness(model);
    expect(web.status).toBe('warning');
    expect(web.issues).toEqual([
      expect.objectContaining({
        severity: 'warning',
        code: 'fallback',
        attribute_id: name,
        locale: 'sv-SE',
        fallback_locale: 'en'
      })
    ]);
    expect(web.issues[0]!.entity_ids.toSorted()).toEqual([size, other].toSorted());
    expect(web.locales).toEqual([
      { locale: 'en', status: 'ready' },
      { locale: 'sv-SE', status: 'warning' }
    ]);
  });

  it('tells rules that only warn from those a value breaks', async () => {
    const soft = await attribute({
      code: 'soft',
      label: 'Soft',
      type: 'text',
      config: { pattern: '^[A-Z]+$', severity: 'warning' }
    });
    const hard = await attribute({ code: 'hard', label: 'Hard', type: 'text', config: {} });
    await call('PUT', path(model, soft), { value: 'lower' });
    await call('PUT', path(model, hard), { value: 'lower' });
    // Tightened after the value was saved
    const tightened = await call('PATCH', `${base}/attributes/${hard}`, {
      config: { pattern: '^[A-Z]+$' }
    });
    expect(tightened.status).toBe(200);

    const web = await readiness(model);
    expect(web.issues).toEqual([
      expect.objectContaining({ severity: 'blocking', code: 'invalid', attribute_id: hard }),
      expect.objectContaining({ severity: 'warning', code: 'rule_warning', attribute_id: soft })
    ]);
    expect(web.issues[0]!.entity_ids.toSorted()).toEqual([size, other].toSorted());
  });

  it('blocks a record the channel rejected until the rejection is replaced or dismissed', async () => {
    const report = (body: unknown) => call('POST', `${base}/channels/web/rejections`, body);

    expect(
      (await report({ rejections: [{ entity_id: randomUUID(), reason: 'Unknown' }] })).status
    ).toBe(400);
    expect(
      (
        await report({
          rejections: [{ entity_id: size, identifier: { system: 'erp', id: '1' }, reason: 'x' }]
        })
      ).status
    ).toBe(400);

    const first = await report({
      rejections: [{ entity_id: other, field: sku, locale: 'en', reason: 'GTIN missing' }]
    });
    expect(await first.json()).toEqual({ created: 1, cleared: 0 });
    let web = await readiness(model);
    expect(web.issues).toEqual([
      expect.objectContaining({
        severity: 'blocking',
        code: 'rejected',
        attribute_id: sku,
        locale: 'en',
        message: 'GTIN missing',
        entity_ids: [other]
      })
    ]);
    expect(web.locales).toEqual([
      { locale: 'en', status: 'blocked' },
      { locale: 'sv-SE', status: 'ready' }
    ]);

    const again = await report({
      replace: true,
      rejections: [{ entity_id: other, reason: 'Product type retired' }]
    });
    expect(await again.json()).toEqual({ created: 1, cleared: 1 });
    web = await readiness(model);
    expect(web.issues.map(issue => issue.message)).toEqual(['Product type retired']);

    const listed = (await (
      await call('GET', `${base}/channels/web/rejections?entity_id=${other}`)
    ).json()) as { id: string }[];
    expect(listed).toHaveLength(1);

    const dismissed = await call('DELETE', `${base}/entities/${model}/rejections/${listed[0]!.id}`);
    expect(await dismissed.json()).toEqual({ ok: true });
    expect((await readiness(model)).issues).toEqual([]);
    expect(
      (await call('DELETE', `${base}/entities/${model}/rejections/${listed[0]!.id}`)).status
    ).toBe(404);
  });

  it('previews what the channel export holds for a variant', async () => {
    await call('PUT', path(model, name, 'en', 'web'), { value: 'Chair' });
    await call('PUT', path(size, sku), { value: 'S-1' });

    const preview = await call(
      'GET',
      `${base}/entities/${model}/readiness/preview?channel=web&locale=en&variant=${size}`
    );
    expect(preview.status).toBe(200);
    const { entity_id, values } = (await preview.json()) as {
      entity_id: string;
      values: Record<string, unknown>;
    };
    expect(entity_id).toBe(size);
    expect(values).toEqual({ [name]: 'Chair', [sku]: 'S-1' });

    const exported = (await (
      await call('GET', `${base}/channels/web/export?locale=en`)
    ).json()) as { entity_id: string; values: unknown }[];
    expect(exported.find(entry => entry.entity_id === size)?.values).toEqual({
      name: 'Chair',
      sku: 'S-1'
    });

    // The model itself is not sent at the variant level
    expect(
      (
        await call(
          'GET',
          `${base}/entities/${model}/readiness/preview?channel=web&locale=en&variant=${model}`
        )
      ).status
    ).toBe(400);
  });
});

describe('required assets', () => {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  const document = async (
    expires_at: string | null,
    link = true,
    entity = model,
    { kind = 'document', role = 'certificate' }: { kind?: AssetKind; role?: string } = {}
  ) => {
    const assetId = randomUUID();
    await db.assets.createAsset({
      id: assetId,
      workspace_id: 'default',
      kind,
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
    if (link) {
      await db.assetLinks.createLink({
        workspace_id: 'default',
        id: randomUUID(),
        entity_id: entity,
        asset_id: assetId,
        role_code: role,
        sort_order: 0,
        created_by: null,
        created_at: now
      });
    }
    return assetId;
  };

  const typeOf = async () => (await db.entities.getEntity('default', model))!.entity_type_id;

  const require = async () => {
    const response = await call(
      'PUT',
      `${base}/entity-types/${await typeOf()}/asset-requirements`,
      {
        requirements: [
          {
            channel: 'web',
            role_code: 'certificate',
            kind: 'document',
            min_count: 1,
            blocking: true
          }
        ]
      }
    );
    expect(response.status).toBe(200);
  };

  it('blocks a record without the document, and not one that has it', async () => {
    await require();
    const missing = await readiness(model);
    expect(missing.status).toBe('blocked');
    expect(missing.issues).toEqual([
      expect.objectContaining({
        severity: 'blocking',
        code: 'asset',
        asset_role: 'certificate',
        asset_kind: 'document',
        asset_required: 1,
        asset_found: 0,
        asset_status: 'missing',
        entity_ids: expect.arrayContaining([size, other])
      })
    ]);

    // A link at the model reaches its variants
    await document(null);
    const ready = await readiness(model);
    expect(ready.status).toBe('ready');
    expect(ready.issues).toEqual([]);
  });

  it('blocks when the only document has expired, and warns when it expires soon', async () => {
    await require();
    await document(day(-3));
    const expired = (await readiness(model)).issues;
    expect(expired).toEqual([
      expect.objectContaining({
        severity: 'blocking',
        asset_status: 'expired',
        asset_expires: day(-3)
      })
    ]);

    await document(day(10));
    const expiring = await readiness(model);
    expect(expiring.status).toBe('warning');
    expect(expiring.issues).toEqual([
      expect.objectContaining({
        severity: 'warning',
        asset_status: 'expiring',
        asset_expires: day(10)
      })
    ]);

    await document(day(200));
    expect((await readiness(model)).status).toBe('ready');
  });

  it('lets a family add to what its type requires and lists both as effective', async () => {
    await require();
    const familyId = (await db.entities.getEntity('default', model))!.family_id;
    const response = await call('PUT', `${base}/families/${familyId}/asset-requirements`, {
      requirements: [
        {
          channel: 'web',
          role_code: 'certificate',
          kind: 'document',
          min_count: 1,
          blocking: true
        },
        { channel: 'web', role_code: 'test_report', kind: 'document', min_count: 1, blocking: true }
      ]
    });
    // What the type requires is inherited, so the family keeps only the addition
    expect(await response.json()).toEqual([
      { channel: 'web', role_code: 'test_report', kind: 'document', min_count: 1, blocking: true }
    ]);

    const effective = (await (
      await call('GET', `${base}/families/${familyId}/effective`)
    ).json()) as {
      asset_requirements: { role_code: string; inherited: unknown }[];
    };
    expect(effective.asset_requirements).toEqual([
      expect.objectContaining({
        role_code: 'certificate',
        inherited: { min_count: 1, blocking: true }
      }),
      expect.objectContaining({ role_code: 'test_report', inherited: null })
    ]);
  });

  it('refuses a role that does not take documents', async () => {
    const response = await call(
      'PUT',
      `${base}/entity-types/${await typeOf()}/asset-requirements`,
      {
        requirements: [
          { channel: 'web', role_code: 'main', kind: 'document', min_count: 1, blocking: true }
        ]
      }
    );
    expect(response.status).toBe(400);
  });

  const requireAssets = async (requirements: Record<string, unknown>[]) =>
    call('PUT', `${base}/entity-types/${await typeOf()}/asset-requirements`, {
      requirements: requirements.map(one => ({
        channel: 'web',
        min_count: 1,
        blocking: true,
        ...one
      }))
    });

  it('blocks a record without enough images or videos', async () => {
    const required = [
      { role_code: 'gallery', kind: 'image', min_count: 2 },
      { role_code: 'product_video', kind: 'video' }
    ];
    expect((await requireAssets(required)).status).toBe(200);
    await document(null, true, model, { kind: 'image', role: 'gallery' });
    const blocked = await readiness(model);
    expect(blocked.status).toBe('blocked');
    expect(blocked.issues.filter(issue => issue['code'] === 'asset')).toEqual([
      expect.objectContaining({
        severity: 'blocking',
        asset_role: 'gallery',
        asset_kind: 'image',
        asset_required: 2,
        asset_found: 1
      }),
      expect.objectContaining({ asset_role: 'product_video', asset_kind: 'video', asset_found: 0 })
    ]);

    await document(null, true, model, { kind: 'image', role: 'gallery' });
    await document(null, true, model, { kind: 'video', role: 'product_video' });
    expect((await readiness(model)).issues.filter(issue => issue['code'] === 'asset')).toEqual([]);
  });

  it('says nothing of a requirement that only counts towards quality', async () => {
    await requireAssets([{ role_code: 'gallery', kind: 'image', blocking: false }]);
    expect(await readiness(model)).toMatchObject({ status: 'ready', issues: [] });
  });

  it('refuses more than one asset in a role that holds one', async () => {
    const response = await requireAssets([{ role_code: 'main', kind: 'image', min_count: 2 }]);
    expect(response.status).toBe(400);
  });

  it('stores what a family tightens and drops what it would loosen', async () => {
    await requireAssets([{ role_code: 'gallery', kind: 'image', min_count: 2 }]);
    const familyId = (await db.entities.getEntity('default', model))!.family_id;
    const set = async (min_count: number, blocking: boolean) =>
      (
        await call('PUT', `${base}/families/${familyId}/asset-requirements`, {
          requirements: [
            { channel: 'web', role_code: 'gallery', kind: 'image', min_count, blocking }
          ]
        })
      ).json();
    expect(await set(1, false)).toEqual([]);
    expect(await set(3, false)).toEqual([
      { channel: 'web', role_code: 'gallery', kind: 'image', min_count: 3, blocking: true }
    ]);
  });
});

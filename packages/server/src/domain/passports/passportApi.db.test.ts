import { randomUUID } from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const workspace = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let recordId: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

/** Without signing in. */
const publicGet = (path: string) => app.request(`/api/public/passport/default/${path}`);

const create = async (path: string, body: object) => {
  const response = await call('POST', `${workspace}/${path}`, body);
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
};

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  admin = login.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en',
    label: 'English',
    fallback_code: null,
    enabled: true,
    created_at: new Date()
  });

  const group = await create('attribute-groups', { code: 'basics', label: 'Basics' });
  const attribute = (code: string) =>
    create('attributes', { code, label: code, type: 'text', config: {}, group_ids: [group] });
  const origin = await attribute('origin');
  const secret = await attribute('secret');
  await attribute('gtin');
  await attribute('batch');
  await attribute('serial');
  await call('POST', `${workspace}/entity-types`, { code: 'product', label: 'Product' });
  const type = await db.entities.getEntityTypeByCode('default', 'product');
  await db.entities.setEntityTypeGroups('default', type!.id, [group]);
  recordId = (
    (await (await call('POST', `${workspace}/entities`, { entity_type_id: type!.id })).json()) as {
      id: string;
    }
  ).id;
  for (const [attributeId, value] of [
    [origin, 'Sweden <b>'],
    [secret, 'internal only']
  ]) {
    const set = await call('PUT', `${workspace}/entities/${recordId}/values/${attributeId}/*/*/*`, {
      value
    });
    expect(set.status).toBe(200);
  }
  const created = await call('POST', `${workspace}/channels`, {
    code: 'dpp',
    label: 'Product passport',
    locale_codes: ['en'],
    attribute_mappings: [{ attribute_id: origin, target_field: 'country_of_origin' }]
  });
  expect(created.status, await created.clone().text()).toBe(201);
});

afterEach(() => db.core.close());

type LinkSettings = {
  gtin_attribute: string | null;
  batch_attribute: string | null;
  serial_attribute: string | null;
  target_template: string | null;
};

const NO_LINK: LinkSettings = {
  gtin_attribute: null,
  batch_attribute: null,
  serial_attribute: null,
  target_template: null
};

const settings = (body: {
  enabled: boolean;
  public: boolean;
  digital_link?: Partial<LinkSettings>;
  serial_items?: boolean;
}) =>
  call('PUT', `${workspace}/channels/dpp/passport`, {
    ...body,
    digital_link: { ...NO_LINK, ...body.digital_link }
  });

describe('passport settings', () => {
  it('are off for a channel until turned on, and a passport that is off is not public', async () => {
    const before = await call('GET', `${workspace}/channels/dpp/passport`);
    expect(await before.json()).toEqual({
      channel: 'dpp',
      enabled: false,
      public: false,
      digital_link: NO_LINK,
      serial_items: false
    });

    const off = await settings({ enabled: false, public: true });
    expect(await off.json()).toEqual({
      channel: 'dpp',
      enabled: false,
      public: false,
      digital_link: NO_LINK,
      serial_items: false
    });

    const on = await settings({ enabled: true, public: true });
    expect(await on.json()).toEqual({
      channel: 'dpp',
      enabled: true,
      public: true,
      digital_link: NO_LINK,
      serial_items: false
    });
    expect(await (await call('GET', `${workspace}/channels/dpp/passport`)).json()).toMatchObject({
      enabled: true,
      public: true
    });
  });

  it('are refused without the right to edit the model, and for an unknown channel', async () => {
    expect(
      (
        await call('PUT', `${workspace}/channels/missing/passport`, {
          enabled: true,
          public: false,
          digital_link: NO_LINK
        })
      ).status
    ).toBe(404);
    const response = await app.request(`/api${workspace}/channels/dpp/passport`);
    expect(response.status).toBe(401);
  });
});

describe('public passport', () => {
  it('is served to anyone, only with the attributes the channel maps', async () => {
    await settings({ enabled: true, public: true });
    const response = await publicGet(`dpp/${recordId}`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({
      record: recordId,
      channel: 'dpp',
      locale: 'en',
      data: { country_of_origin: 'Sweden <b>' }
    });
  });

  it('is also a page that escapes what it shows', async () => {
    await settings({ enabled: true, public: true });
    const response = await publicGet(`dpp/${recordId}/page`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('Sweden &lt;b&gt;');
    expect(html).not.toContain('Sweden <b>');
    expect(html).not.toContain('internal only');
  });

  it('shows labels, options, measurements and tables as people read them', async () => {
    await settings({ enabled: true, public: true });
    const group = (await db.attributes.listGroups('default')).find(g => g.code === 'basics')!.id;
    const add = (code: string, type: string, config: object) =>
      create('attributes', { code, label: `${code} <i>`, type, config, group_ids: [group] });
    const weight = await add('weight', 'measurement', { family: 'weight', default_unit: 'kg' });
    const grade = await add('grade', 'select', { options: [{ code: 'a', label: 'Best & only' }] });
    const parts = await add('parts', 'table', {
      columns: [
        { code: 'name', label: 'Part', kind: 'text' },
        { code: 'share', label: 'Share', kind: 'decimal', unit: '%' }
      ]
    });
    for (const [id, value] of [
      [weight, { amount: 12, unit: 'kg' }],
      [grade, 'a'],
      [parts, [{ name: '<script>', share: '2.5' }]]
    ] as const) {
      const set = await call('PUT', `${workspace}/entities/${recordId}/values/${id}/*/*/*`, {
        value
      });
      expect(set.status, await set.clone().text()).toBe(200);
    }
    const mapped = await call('PATCH', `${workspace}/channels/dpp`, {
      attribute_mappings: [
        { attribute_id: weight, target_field: 'weight' },
        { attribute_id: grade, target_field: 'grade' },
        { attribute_id: parts, target_field: 'parts' }
      ]
    });
    expect(mapped.status, await mapped.clone().text()).toBe(200);

    const html = await (await publicGet(`dpp/${recordId}/page`)).text();
    expect(html).toContain('<dt>weight &lt;i&gt;</dt><dd>12 kg</dd>');
    expect(html).toContain('<dd>Best &amp; only</dd>');
    expect(html).toContain('<th>Share (%)</th>');
    expect(html).toContain('<td>&lt;script&gt;</td><td>2.5</td>');
    expect((await (await publicGet(`dpp/${recordId}`)).json()).data).toEqual({
      weight: { amount: 12, unit: 'kg' },
      grade: 'a',
      parts: [{ name: '<script>', share: '2.5' }]
    });
  });

  it('is not found when it is not public, turned off, or the record or locale is unknown', async () => {
    expect((await publicGet(`dpp/${recordId}`)).status).toBe(404);
    await settings({ enabled: true, public: false });
    expect((await publicGet(`dpp/${recordId}`)).status).toBe(404);
    await settings({ enabled: true, public: true });
    expect((await publicGet(`dpp/${recordId}`)).status).toBe(200);
    expect((await publicGet(`dpp/${randomUUID()}`)).status).toBe(404);
    expect((await publicGet(`dpp/${recordId}?locale=sv`)).status).toBe(404);
    expect((await publicGet(`other/${recordId}`)).status).toBe(404);
    await settings({ enabled: false, public: false });
    expect((await publicGet(`dpp/${recordId}`)).status).toBe(404);
  });

  it('is not served for an archived record', async () => {
    await settings({ enabled: true, public: true });
    const entity = (await db.entities.getEntity('default', recordId))!;
    await db.entities.updateEntity({ ...entity, status: 'archived' } as never);
    expect((await publicGet(`dpp/${recordId}`)).status).toBe(404);
  });
});

const GTIN = '4006381333931';
const GTIN14 = '04006381333931';
const LINK = { gtin_attribute: 'gtin', batch_attribute: 'batch', serial_attribute: 'serial' };

const setText = async (code: string, value: string, record = recordId) => {
  const attribute = (await db.attributes.listAttributes('default', false)).find(
    candidate => candidate.code === code
  )!;
  const set = await call('PUT', `${workspace}/entities/${record}/values/${attribute.id}/*/*/*`, {
    value
  });
  expect(set.status, await set.clone().text()).toBe(200);
};

const resolve = (path: string) =>
  app.request(`/api/public/dl/default/dpp/${path}`, { redirect: 'manual' });

describe('digital link settings', () => {
  it('are kept, and refuse attributes that are not plain text and unusable targets', async () => {
    const saved = await settings({
      enabled: true,
      public: true,
      digital_link: { ...LINK, target_template: 'https://brand.example/p/{gtin}' }
    });
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(await (await call('GET', `${workspace}/channels/dpp/passport`)).json()).toMatchObject({
      digital_link: { ...LINK, target_template: 'https://brand.example/p/{gtin}' }
    });

    expect(
      (await settings({ enabled: true, public: true, digital_link: { gtin_attribute: 'nope' } }))
        .status
    ).toBe(400);
    expect(
      (await settings({ enabled: true, public: true, digital_link: { batch_attribute: 'batch' } }))
        .status
    ).toBe(400);
    for (const target_template of ['javascript:alert(1)', 'https://x.example/{nope}']) {
      expect(
        (
          await settings({
            enabled: true,
            public: true,
            digital_link: { gtin_attribute: 'gtin', target_template }
          })
        ).status
      ).toBe(400);
    }
  });
});

describe('digital link resolver', () => {
  beforeEach(async () => {
    await setText('gtin', GTIN);
  });

  it('redirects to the passport page of the record by default, for any way of writing the GTIN', async () => {
    await settings({ enabled: true, public: true, digital_link: { gtin_attribute: 'gtin' } });
    for (const gtin of [GTIN14, GTIN]) {
      const response = await resolve(`01/${gtin}`);
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(
        `/api/public/passport/default/dpp/${recordId}/page`
      );
    }
  });

  it('redirects to the expanded target of the channel', async () => {
    await setText('batch', 'L 1');
    await settings({
      enabled: true,
      public: true,
      digital_link: {
        ...LINK,
        target_template: 'https://brand.example/p/{gtin}?lot={batch}&s={serial}'
      }
    });
    const response = await resolve(`01/${GTIN14}/10/L%201`);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`https://brand.example/p/${GTIN14}?lot=L%201&s=`);
  });

  it('needs the batch and serial the record holds', async () => {
    await setText('batch', 'L1');
    await settings({ enabled: true, public: true, digital_link: LINK });
    expect((await resolve(`01/${GTIN14}`)).status).toBe(404);
    expect((await resolve(`01/${GTIN14}/10/L2`)).status).toBe(404);
    expect((await resolve(`01/${GTIN14}/10/L1`)).status).toBe(302);
    expect((await resolve(`01/${GTIN14}/10/L1/21/9`)).status).toBe(404);
  });

  it('is not found for an unknown or invalid GTIN, a private or archived passport', async () => {
    await settings({ enabled: true, public: false, digital_link: LINK });
    expect((await resolve(`01/${GTIN14}`)).status).toBe(404);
    await settings({ enabled: true, public: true, digital_link: LINK });
    expect((await resolve(`01/${GTIN14}`)).status).toBe(302);
    expect((await resolve('01/04006381333932')).status).toBe(404);
    expect((await resolve('01/00000096385074')).status).toBe(404);
    expect((await resolve(`01/${GTIN14}/99/x`)).status).toBe(404);
    const entity = (await db.entities.getEntity('default', recordId))!;
    await db.entities.updateEntity({ ...entity, status: 'archived' } as never);
    expect((await resolve(`01/${GTIN14}`)).status).toBe(404);
  });
});

describe('passport QR codes', () => {
  const qr = (path = '', cookie = admin) =>
    call('GET', `${workspace}/channels/dpp/passport/qr${path}`, undefined, cookie);

  beforeEach(async () => {
    await setText('gtin', GTIN);
    await settings({ enabled: true, public: true, digital_link: LINK });
  });

  it('downloads the QR code of one record as an SVG', async () => {
    await setText('batch', 'L1');
    const response = await qr(`/${recordId}`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get('content-type')).toContain('image/svg+xml');
    expect(response.headers.get('content-disposition')).toContain(`${GTIN14}-L1.svg`);
    expect(await response.text()).toContain('<svg');
  });

  it('is not found without a valid GTIN, for an unknown record or when the passport is off', async () => {
    expect((await qr(`/${randomUUID()}`)).status).toBe(404);
    await setText('gtin', '123');
    expect((await qr(`/${recordId}`)).status).toBe(404);
    await settings({ enabled: false, public: false });
    expect((await qr(`/${recordId}`)).status).toBe(404);
  });

  it('needs signing in', async () => {
    expect(
      (await app.request(`/api${workspace}/channels/dpp/passport/qr/${recordId}`)).status
    ).toBe(401);
  });

  it('downloads many as a ZIP, listing the records without a GTIN', async () => {
    const type = await db.entities.getEntityTypeByCode('default', 'product');
    const other = (
      (await (
        await call('POST', `${workspace}/entities`, { entity_type_id: type!.id })
      ).json()) as {
        id: string;
      }
    ).id;
    const response = await qr();
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual([`${GTIN14}.svg`, 'skipped.csv']);
    expect(strFromU8(files['skipped.csv']!)).toBe(`record,reason\n${other},No valid GTIN\n`);

    const only = unzipSync(new Uint8Array(await (await qr(`?records=${recordId}`)).arrayBuffer()));
    expect(strFromU8(only['skipped.csv']!)).toBe('record,reason\n');
  });
});

describe('passports of serial items', () => {
  const ITEM_LINK = { gtin_attribute: 'gtin' };
  let origin: string;
  let secret: string;

  const lot = async (kind: 'batch' | 'serial', code: string, body: object = {}) =>
    create(`entities/${recordId}/lots`, { kind, code, ...body });
  const on = (digital_link: Partial<LinkSettings> = ITEM_LINK) =>
    settings({ enabled: true, public: true, digital_link, serial_items: true });
  const passportOf = async (item: string, record = recordId) =>
    publicGet(`dpp/${record}/items/${item}`);
  const list = (query = '', record = recordId) =>
    call('GET', `${workspace}/channels/dpp/passport/records/${record}/items${query}`);
  const linkOf = async (item: string, record = recordId) => {
    const { items } = (await (await list('', record)).json()) as {
      items: { id: string; link: string }[];
    };
    return items.find(({ id }) => id === item)!.link;
  };
  /** Follows a link as a scanner does, to the passport as data. */
  const follow = async (link: string) => {
    let path = new URL(link).pathname;
    const first = await app.request(path, { redirect: 'manual' });
    if (first.status === 302) path = first.headers.get('location')!;
    return (await (await app.request(path.replace(/\/page$/, ''))).json()) as {
      record: string;
      item: { serial: string };
    };
  };

  beforeEach(async () => {
    const attributes = await db.attributes.listAttributes('default', false);
    origin = attributes.find(({ code }) => code === 'origin')!.id;
    secret = attributes.find(({ code }) => code === 'secret')!.id;
    const group = (await db.attributes.listGroups('default')).find(g => g.code === 'basics')!.id;
    for (const kind of ['batch', 'serial'] as const) {
      await db.lots.setKindGroups('default', kind, [group]);
    }
  });

  it('use the values of the item, then of its batch, then of the record', async () => {
    await on({});
    const batch = await lot('batch', 'B1', { values: [{ attribute_id: origin, value: 'Batch' }] });
    const own = await lot('serial', 'S1', {
      parent_lot_id: batch,
      values: [
        { attribute_id: origin, value: 'Item' },
        { attribute_id: secret, value: 'item secret' }
      ]
    });
    const batched = await lot('serial', 'S2', { parent_lot_id: batch });
    const plain = await lot('serial', 'S3');
    const data = async (item: string) =>
      ((await (await passportOf(item)).json()) as { data: object }).data;
    expect(await data(own)).toEqual({ country_of_origin: 'Item' });
    expect(await data(batched)).toEqual({ country_of_origin: 'Batch' });
    expect(await data(plain)).toEqual({ country_of_origin: 'Sweden <b>' });

    // Nothing is copied, so a change of the model shows on every item without its own value
    await setText('origin', 'Norway');
    expect(await data(plain)).toEqual({ country_of_origin: 'Norway' });
    expect(await data(own)).toEqual({ country_of_origin: 'Item' });

    // Values the kind of lot no longer carries are not published
    await db.lots.setKindGroups('default', 'serial', []);
    expect(await data(own)).toEqual({ country_of_origin: 'Batch' });

    const html = await (await publicGet(`dpp/${recordId}/items/${own}/page`)).text();
    expect(html).toContain('<dt>Serial number</dt>');
    expect(html).toContain('>S1</dd>');
    expect(html).toContain('>B1</dd>');
    expect(html).toContain('Unique identifier');
    expect(html).not.toContain('item secret');
  });

  it('fall back between locales as records do', async () => {
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'sv',
      label: 'Swedish',
      fallback_code: 'en',
      enabled: true,
      created_at: new Date()
    });
    const group = (await db.attributes.listGroups('default')).find(g => g.code === 'basics')!.id;
    const note = await create('attributes', {
      code: 'note',
      label: 'note',
      type: 'text',
      config: {},
      localizable: true,
      group_ids: [group]
    });
    const mapped = await call('PATCH', `${workspace}/channels/dpp`, {
      locale_codes: ['en', 'sv'],
      attribute_mappings: [{ attribute_id: note, target_field: 'note' }]
    });
    expect(mapped.status, await mapped.clone().text()).toBe(200);
    await on({});
    const item = await lot('serial', 'S1', {
      values: [{ attribute_id: note, locale: 'en', value: 'English' }]
    });
    expect(await (await publicGet(`dpp/${recordId}/items/${item}?locale=sv`)).json()).toMatchObject(
      { locale: 'sv', data: { note: 'English' } }
    );
    const page = await publicGet(`dpp/${recordId}/items/${item}/page?locale=sv`);
    expect(await page.text()).toContain('<dt>Serienummer</dt>');
  });

  it('are not found unless turned on, for an active serial item of the record', async () => {
    const item = await lot('serial', 'S1');
    const batch = await lot('batch', 'B1');
    await settings({ enabled: true, public: true, digital_link: ITEM_LINK });
    expect((await passportOf(item)).status).toBe(404);
    expect((await list()).status).toBe(404);
    await settings({ enabled: true, public: false, serial_items: true });
    expect((await passportOf(item)).status).toBe(404);
    await on();
    expect((await passportOf(item)).status).toBe(200);
    expect((await passportOf(batch)).status).toBe(404);
    expect((await passportOf(randomUUID())).status).toBe(404);
    const type = await db.entities.getEntityTypeByCode('default', 'product');
    const other = await create('entities', { entity_type_id: type!.id });
    expect((await passportOf(item, other)).status).toBe(404);
    await call('PATCH', `${workspace}/lots/${item}`, { status: 'archived' });
    expect((await passportOf(item)).status).toBe(404);
    expect(((await (await list()).json()) as { items: unknown[] }).items).toEqual([]);

    await call('PATCH', `${workspace}/lots/${item}`, { status: 'active' });
    const entity = (await db.entities.getEntity('default', recordId))!;
    await db.entities.updateEntity({ ...entity, status: 'archived' } as never);
    expect((await passportOf(item)).status).toBe(404);
  });

  it('resolve a Digital Link with the serial, and the batch when it has one', async () => {
    await setText('gtin', GTIN);
    const batch = await lot('batch', 'B1');
    const item = await lot('serial', 'S/1', { parent_lot_id: batch });
    await on();
    expect(await linkOf(item)).toMatch(new RegExp(`/01/${GTIN14}/21/S%2F1$`));
    const target = `/api/public/passport/default/dpp/${recordId}/items/${item}/page`;
    for (const path of ['21/S%2F1', '10/B1/21/S%2F1']) {
      const response = await resolve(`01/${GTIN14}/${path}`);
      expect(response.headers.get('location'), path).toBe(target);
    }
    expect((await resolve(`01/${GTIN14}/10/B2/21/S%2F1`)).status).toBe(404);
    expect((await resolve(`01/${GTIN14}/21/nope`)).status).toBe(404);
    // The model keeps its own passport
    expect((await resolve(`01/${GTIN14}`)).headers.get('location')).toBe(
      `/api/public/passport/default/dpp/${recordId}/page`
    );
  });

  it('have a link that leads back to the item, whatever its GTIN and serial', async () => {
    const serials = ['S1', 'S 2', '..', 'å', '100%', 'a?b&c', 'x'.repeat(21)];
    const items = new Map<string, string>();
    for (const serial of serials) items.set(serial, await lot('serial', serial));
    await on();
    // Without a GTIN
    for (const [serial, id] of items) {
      const link = await linkOf(id);
      expect(link).toContain(`/items/${id}/page`);
      expect((await follow(link)).item.serial).toBe(serial);
    }
    await setText('gtin', GTIN);
    for (const [serial, id] of items) {
      const link = await linkOf(id);
      expect(link.includes('/21/'), serial).toBe(['S1', '100%', 'a?b&c'].includes(serial));
      expect((await follow(link)).item.serial).toBe(serial);
    }
    // Shared with another record, written in another way
    const type = await db.entities.getEntityTypeByCode('default', 'product');
    const other = await create('entities', { entity_type_id: type!.id });
    await setText('gtin', GTIN14, other);
    expect(await linkOf(items.get('S1')!)).toContain('/items/');
  });

  it('are listed a page at a time, to those who may see the record', async () => {
    const ids = [];
    for (const serial of ['S1', 'S2', 'S3']) ids.push(await lot('serial', serial));
    await on();
    type Page = { items: { id: string }[]; next: string | null };
    const first = (await (await list('?limit=2')).json()) as Page;
    const second = (await (await list(`?limit=2&after=${first.next}`)).json()) as Page;
    expect([...first.items, ...second.items].map(({ id }) => id)).toEqual(ids.sort());
    expect(second.next).toBeNull();
    expect((await list('', randomUUID())).status).toBe(404);
    const path = `/api${workspace}/channels/dpp/passport/records/${recordId}/items`;
    expect((await app.request(path)).status).toBe(401);
    expect(await (await call('GET', `${workspace}/passports`)).json()).toMatchObject([
      { channel: 'dpp', serial_items: true }
    ]);
  });

  it('have QR codes, one at a time and in pages', async () => {
    await setText('gtin', GTIN);
    const slash = await lot('serial', 'a/1');
    await lot('serial', 'a_1');
    await lot('serial', 'b');
    await on();
    const qr = (path = '') =>
      call('GET', `${workspace}/channels/dpp/passport/qr/${recordId}/items${path}`);
    const one = await qr(`/${slash}`);
    expect(one.status, await one.clone().text()).toBe(200);
    expect(one.headers.get('content-disposition')).toContain('a_1.svg');
    expect(await one.text()).toContain('<svg');
    expect((await qr(`/${randomUUID()}`)).status).toBe(404);
    expect((await qr('?limit=0')).status).toBe(400);
    expect((await qr('?limit=1001')).status).toBe(400);

    const all = await qr();
    expect(all.headers.get('link')).toBeNull();
    const files = unzipSync(new Uint8Array(await all.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(['a_1-2.svg', 'a_1.svg', 'b.svg', 'links.csv']);
    const rows = strFromU8(files['links.csv']!).trim().split('\n');
    expect(rows).toHaveLength(4);
    expect(rows).toContainEqual(expect.stringMatching(/^b,http.*\/21\/b,b\.svg$/));

    const first = await qr('?limit=2');
    const next = /<(.*)>; rel="next"/.exec(first.headers.get('link')!)![1]!;
    const rest = await call('GET', next.replace(/^\/api/, ''));
    expect(rest.headers.get('link')).toBeNull();
    const last = unzipSync(new Uint8Array(await rest.arrayBuffer()));
    expect(Object.keys(last)).toHaveLength(2);

    await settings({ enabled: true, public: true, digital_link: ITEM_LINK });
    expect((await qr()).status).toBe(404);
  });

  it('take the serial from the item, not from an attribute', async () => {
    expect((await on(LINK)).status).toBe(400);
  });
});

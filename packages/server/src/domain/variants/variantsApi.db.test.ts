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

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;

type Json = Record<string, unknown> & { id: string };

const call = (method: string, path: string, body?: unknown, withCookie = cookie) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: withCookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const create = async (path: string, body: Record<string, unknown>) => {
  const response = await call('POST', path, body);
  expect(response.status).toBe(201);
  return (await response.json()) as Json;
};

let typeId: string;
let familyId: string;
let description: string;
let colour: string;
let colourNote: string;
let size: string;
let ean: string;
let definitionId: string;

const levels = () => [
  { axes: [colour], attributes: [colourNote] },
  { axes: [size], attributes: [ean] }
];

const entity = async (body: Record<string, unknown>) =>
  call('POST', `${base}/entities`, { entity_type_id: typeId, ...body });

const created = async (body: Record<string, unknown>) => {
  const response = await entity(body);
  expect(response.status).toBe(201);
  return (await response.json()) as Json;
};

const colourOf = (parent: Json, value: string) =>
  created({ parent_id: parent.id, axis_values: { [colour]: value } });
const sizeOf = (parent: Json, value: string) =>
  created({ parent_id: parent.id, axis_values: { [size]: value } });

const put = (entityId: string, attributeId: string, value: unknown) =>
  call('PUT', `${base}/entities/${entityId}/values/${attributeId}/*/*/*`, {
    value
  });

const read = async (entityId: string) =>
  (await (await call('GET', `${base}/entities/${entityId}/values?locale=*&channel=*`)).json()) as {
    attribute_id: string;
    value: unknown;
    inherited: boolean;
    overridden: boolean;
    review: { by: { id: string; name: string } | null; at: string } | null;
  }[];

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

  const group = await create(`${base}/attribute-groups`, {
    code: 'general',
    label: 'General'
  });
  const attribute = async (code: string) =>
    (
      await create(`${base}/attributes`, {
        code,
        label: code,
        type: 'text',
        config: {},
        group_ids: [group.id]
      })
    ).id;
  description = await attribute('description');
  colour = await attribute('colour');
  colourNote = await attribute('colour_note');
  size = await attribute('size');
  ean = await attribute('ean');

  const type = await create(`${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    base_group_ids: [group.id]
  });
  typeId = type.id;
  familyId = type['default_family_id'] as string;

  definitionId = (
    await create(`${base}/families/${familyId}/variant-definitions`, {
      code: 'colour_size',
      label: 'Colour and size',
      levels: levels()
    })
  ).id;
});

afterEach(() => db.core.close());

describe('variant definitions', () => {
  it('lists, validates and protects definitions', async () => {
    const list = await (
      await call('GET', `${base}/families/${familyId}/variant-definitions`)
    ).json();
    expect(list).toMatchObject([{ code: 'colour_size', levels: levels() }]);

    const path = `${base}/families/${familyId}/variant-definitions`;
    const attempt = (code: string, body: unknown) =>
      call('POST', path, { code, label: code, levels: body });
    // An attribute is owned by one level only
    expect(
      (
        await attempt('twice', [
          { axes: [colour], attributes: [] },
          { axes: [size], attributes: [colour] }
        ])
      ).status
    ).toBe(400);
    // Siblings need an axis to tell them apart
    expect((await attempt('no_axis', [{ axes: [], attributes: [colour] }])).status).toBe(400);
    expect((await attempt('colour_size', levels())).status).toBe(409);
    expect((await call('POST', path, { code: 'x', label: 'x', levels: levels() }, '')).status).toBe(
      401
    );
  });

  it('only changes the levels of a definition that nothing uses', async () => {
    const swapped = [{ axes: [size], attributes: [] }];
    expect(
      (
        await call('PATCH', `${base}/variant-definitions/${definitionId}`, {
          levels: swapped
        })
      ).status
    ).toBe(200);
    const root = await created({ variant_definition_id: definitionId });
    expect(root['variant_definition_id']).toBe(definitionId);
    expect(
      (
        await call('PATCH', `${base}/variant-definitions/${definitionId}`, {
          levels: levels()
        })
      ).status
    ).toBe(409);
    expect((await call('DELETE', `${base}/variant-definitions/${definitionId}`)).status).toBe(409);
  });
});

describe('variant trees', () => {
  it('needs a definition on the root, and axis values on a variant', async () => {
    const plain = await created({});
    expect((await entity({ parent_id: plain.id })).status).toBe(400);

    const root = await created({ variant_definition_id: definitionId });
    expect(root['family_id']).toBe(familyId);
    expect((await entity({ parent_id: root.id })).status).toBe(400);
    expect((await entity({ parent_id: root.id, axis_values: { [size]: 'M' } })).status).toBe(400);
    expect((await entity({ axis_values: { [colour]: 'Red' } })).status).toBe(400);

    const red = await colourOf(root, 'Red');
    expect(red).toMatchObject({ parent_id: root.id, family_id: familyId });
    expect(red['variant_definition_id']).toBe(definitionId);
    const medium = await sizeOf(red, 'M');
    // The definition has two levels
    expect((await entity({ parent_id: medium.id, axis_values: { [size]: 'M' } })).status).toBe(400);
  });

  it('supports more than two levels and tells inherited values from local ones', async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const medium = await sizeOf(red, 'M');

    expect((await put(root.id, description, 'A jacket')).status).toBe(200);
    expect((await put(red.id, colourNote, 'Bright')).status).toBe(200);
    expect((await put(medium.id, ean, '123')).status).toBe(200);

    const values = new Map((await read(medium.id)).map(value => [value.attribute_id, value]));
    expect(values.get(description)).toMatchObject({
      value: 'A jacket',
      inherited: true
    });
    expect(values.get(colourNote)).toMatchObject({
      value: 'Bright',
      inherited: true
    });
    expect(values.get(ean)).toMatchObject({ value: '123', inherited: false });
    // Axis values are stored on the variant itself
    expect(values.get(size)).toMatchObject({ value: 'M', inherited: false });
    expect(values.get(colour)).toMatchObject({ value: 'Red', inherited: true });
  });

  it('edits each attribute at one level only', async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const medium = await sizeOf(red, 'M');

    expect((await put(medium.id, description, 'Override')).status).toBe(400);
    expect((await put(red.id, ean, '123')).status).toBe(400);
    expect((await put(root.id, colourNote, 'Bright')).status).toBe(400);
    // An axis is set when the variant is created
    expect((await put(red.id, colour, 'Blue')).status).toBe(400);
  });

  it('keeps sibling axis combinations unique', async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    await colourOf(root, 'Blue');
    expect((await entity({ parent_id: root.id, axis_values: { [colour]: 'Red' } })).status).toBe(
      409
    );

    // The same combination under another parent is fine
    const other = await created({ variant_definition_id: definitionId });
    await colourOf(other, 'Red');
    await sizeOf(red, 'M');
    expect((await entity({ parent_id: red.id, axis_values: { [size]: 'M' } })).status).toBe(409);
  });

  it('deletes a variant tree from the bottom up', async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    expect((await call('DELETE', `${base}/entities/${root.id}`)).status).toBe(409);
    expect((await call('DELETE', `${base}/entities/${red.id}`)).status).toBe(200);
    expect((await call('DELETE', `${base}/entities/${root.id}`)).status).toBe(200);
  });

  it('reads the whole tree from any record in it', async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const small = await sizeOf(red, 'S');
    await colourOf(root, 'Blue');

    const response = await call('GET', `${base}/entities/${small.id}/tree`);
    expect(response.status).toBe(200);
    const tree = (await response.json()) as {
      root_id: string;
      variant_definition_id: string;
      items: {
        id: string;
        parent_id: string | null;
        level: number;
        axis_values: object;
      }[];
    };
    expect(tree.root_id).toBe(root.id);
    expect(tree.variant_definition_id).toBe(definitionId);
    expect(tree.items).toHaveLength(4);
    expect(tree.items[0]).toMatchObject({
      id: root.id,
      parent_id: null,
      level: 0,
      axis_values: {}
    });
    expect(tree.items.find(item => item.id === red.id)).toMatchObject({
      parent_id: root.id,
      level: 1,
      axis_values: { [colour]: 'Red' }
    });
    expect(tree.items.find(item => item.id === small.id)).toMatchObject({
      parent_id: red.id,
      level: 2,
      axis_values: { [size]: 'S' }
    });
    expect((await call('GET', `${base}/entities/nope/tree`)).status).toBe(404);
  });

  it('reads a record without variants as a tree of one', async () => {
    const single = await created({});
    const response = await call('GET', `${base}/entities/${single.id}/tree`);
    expect(await response.json()).toMatchObject({
      root_id: single.id,
      variant_definition_id: null,
      items: [{ id: single.id, level: 0 }]
    });
  });

  it('moves a variant to another parent', async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const blue = await colourOf(root, 'Blue');
    const medium = await sizeOf(red, 'M');
    await put(red.id, colourNote, 'Bright');
    await put(blue.id, colourNote, 'Cool');
    await put(medium.id, ean, '123');

    const move = (id: string, parentId: string) =>
      call('POST', `${base}/entities/${id}/move`, { parent_id: parentId });
    expect((await move(medium.id, blue.id)).status).toBe(200);

    const values = new Map((await read(medium.id)).map(value => [value.attribute_id, value]));
    expect(values.get(colourNote)).toMatchObject({
      value: 'Cool',
      inherited: true
    });
    // Its own values move with it
    expect(values.get(ean)).toMatchObject({ value: '123', inherited: false });
    expect(await (await call('GET', `${base}/entities?parent_id=${blue.id}`)).json()).toHaveLength(
      1
    );

    // A root cannot move, nor can a variant move to another level or below itself
    expect((await move(root.id, red.id)).status).toBe(400);
    expect((await move(medium.id, root.id)).status).toBe(400);
    expect((await move(red.id, medium.id)).status).toBe(400);
    expect((await move(blue.id, 'missing')).status).toBe(404);

    // A sibling with the same axis values blocks the move
    const second = await sizeOf(red, 'M');
    expect((await move(second.id, blue.id)).status).toBe(409);
  });
});

describe('definition migrations', () => {
  const migrate = (action: 'preview' | 'apply', body: Record<string, unknown>) =>
    call('POST', `${base}/variant-definitions/${definitionId}/${action}-migration`, body);

  const tree = async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const medium = await sizeOf(red, 'M');
    await put(medium.id, ean, '123');
    return { root, red, medium };
  };

  it('previews without changing anything', async () => {
    await tree();
    const dropped = [{ axes: [colour], attributes: [colourNote, ean] }];
    const response = await migrate('preview', { levels: dropped });
    expect(await response.json()).toMatchObject({
      entity_count: 3,
      blocking: true,
      problems: [{ kind: 'level_removed' }]
    });
    expect(
      await (await call('GET', `${base}/variant-definitions/${definitionId}`)).status
    ).toBeGreaterThan(0);
    const list = (await (
      await call('GET', `${base}/families/${familyId}/variant-definitions`)
    ).json()) as { levels: unknown }[];
    expect(list[0]?.levels).toEqual(levels());
  });

  it('refuses a new axis the existing variants have no value for', async () => {
    await tree();
    const extra = await create(`${base}/attributes`, {
      code: 'fit',
      label: 'Fit',
      type: 'text',
      config: {},
      group_ids: [(await (await call('GET', `${base}/attribute-groups`)).json())[0].id]
    });
    const next = [levels()[0], { axes: [size, extra.id], attributes: [ean] }];
    const preview = await (await migrate('preview', { levels: next })).json();
    expect(preview).toMatchObject({
      blocking: true,
      problems: [{ kind: 'axis_missing' }]
    });
    expect(await (await migrate('apply', { levels: next })).json()).toMatchObject({
      applied: false
    });
  });

  it('applies when only misplaced values are in the way, and they are discarded', async () => {
    const { root, red, medium } = await tree();
    await put(red.id, colourNote, 'Bright');
    // The colour note moves to the size level
    const next = [
      { axes: [colour], attributes: [] },
      { axes: [size], attributes: [ean, colourNote] }
    ];

    const preview = await (await migrate('preview', { levels: next })).json();
    expect(preview).toMatchObject({
      blocking: false,
      problems: [
        {
          kind: 'misplaced_value',
          entity_id: red.id,
          attribute_id: colourNote
        }
      ]
    });
    expect(await (await migrate('apply', { levels: next })).json()).toMatchObject({
      applied: false
    });

    const applied = await migrate('apply', {
      levels: next,
      discard_misplaced_values: true
    });
    expect(await applied.json()).toMatchObject({ applied: true });
    const values = new Map((await read(medium.id)).map(value => [value.attribute_id, value]));
    expect(values.has(colourNote)).toBe(false);
    expect(values.get(ean)).toMatchObject({ value: '123' });
    expect((await put(medium.id, colourNote, 'Bright')).status).toBe(200);
    expect((await put(red.id, colourNote, 'Bright')).status).toBe(400);
    expect((await call('GET', `${base}/entities/${root.id}`)).status).toBe(200);
  });
});

describe('value overrides', () => {
  const overridable = (attributeId: string, value: boolean) =>
    call('PATCH', `${base}/attributes/${attributeId}`, { overridable: value });
  const valueFor = async (entityId: string, attributeId: string) =>
    (await read(entityId)).find(value => value.attribute_id === attributeId);

  it('lets a variant override an overridable attribute for itself and what is below', async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const medium = await sizeOf(red, 'M');
    const large = await sizeOf(red, 'L');
    await put(root.id, description, 'A jacket');

    // Only attributes that allow it can be overridden
    expect((await put(red.id, description, 'Red jacket')).status).toBe(400);
    expect((await overridable(description, true)).status).toBe(200);
    expect((await put(red.id, description, 'Red jacket')).status).toBe(200);
    expect(await valueFor(root.id, description)).toMatchObject({
      value: 'A jacket'
    });
    expect(await valueFor(red.id, description)).toMatchObject({
      value: 'Red jacket',
      inherited: false,
      overridden: true
    });
    expect(await valueFor(medium.id, description)).toMatchObject({
      value: 'Red jacket',
      inherited: true,
      overridden: false
    });

    // A deeper override wins for its own variant only
    await put(medium.id, description, 'Medium jacket');
    expect(await valueFor(medium.id, description)).toMatchObject({
      value: 'Medium jacket'
    });
    expect(await valueFor(large.id, description)).toMatchObject({
      value: 'Red jacket'
    });

    // Changing the override above keeps the one below
    await put(red.id, description, 'Crimson jacket');
    expect(await valueFor(medium.id, description)).toMatchObject({
      value: 'Medium jacket'
    });
    expect(await valueFor(large.id, description)).toMatchObject({
      value: 'Crimson jacket'
    });

    // Removing an override inherits again
    const remove = (id: string) =>
      call('DELETE', `${base}/entities/${id}/values/${description}/*/*/*`);
    const overrides = async () => {
      const tree = (await (await call('GET', `${base}/entities/${root.id}/tree`)).json()) as {
        items: { id: string; overrides: number }[];
      };
      return Object.fromEntries(tree.items.map(item => [item.id, item.overrides]));
    };
    expect(await overrides()).toMatchObject({
      [root.id]: 0,
      [red.id]: 1,
      [medium.id]: 1,
      [large.id]: 0
    });
    expect((await remove(medium.id)).status).toBe(200);
    expect((await overrides())[medium.id]).toBe(0);
    expect(await valueFor(medium.id, description)).toMatchObject({
      value: 'Crimson jacket',
      inherited: true
    });
  });

  it('never overrides an axis, and still refuses a level above the owner', async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const medium = await sizeOf(red, 'M');
    await overridable(colour, true);
    await overridable(ean, true);

    expect((await put(medium.id, colour, 'Blue')).status).toBe(400);
    expect((await put(red.id, colour, 'Blue')).status).toBe(400);
    // Values are still not set on a level above the owner
    expect((await put(red.id, ean, '123')).status).toBe(400);
  });

  it('keeps overrides locked while they exist', async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    await overridable(description, true);
    await put(red.id, description, 'Red jacket');

    expect((await overridable(description, false)).status).toBe(400);
    await call('DELETE', `${base}/entities/${red.id}/values/${description}/*/*/*`);
    expect((await overridable(description, false)).status).toBe(200);
  });

  it('keeps overrides when a variant moves and inherits from the new parent', async () => {
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const blue = await colourOf(root, 'Blue');
    const medium = await sizeOf(red, 'M');
    const small = await sizeOf(red, 'S');
    await overridable(description, true);
    await put(root.id, description, 'A jacket');
    await put(blue.id, description, 'Blue jacket');
    await put(medium.id, description, 'Medium jacket');

    const move = (id: string, parentId: string) =>
      call('POST', `${base}/entities/${id}/move`, { parent_id: parentId });
    expect((await move(medium.id, blue.id)).status).toBe(200);
    expect((await move(small.id, blue.id)).status).toBe(200);
    expect(await valueFor(medium.id, description)).toMatchObject({
      value: 'Medium jacket',
      overridden: true
    });
    expect(await valueFor(small.id, description)).toMatchObject({
      value: 'Blue jacket',
      inherited: true
    });
  });

  describe('review', () => {
    const reviewPath = (id: string, attributeId = description, locale = '*') =>
      `${base}/entities/${id}/values/${attributeId}/${locale}/*/*/review`;
    const mark = async (id: string, attributeId = description, locale = '*') =>
      (await call('POST', reviewPath(id, attributeId, locale))).status;
    const reviewFor = async (id: string) => (await valueFor(id, description))?.review;
    /** How many overrides the record has, and how many of them nobody has confirmed */
    const counts = async (id: string) => {
      const tree = (await (await call('GET', `${base}/entities/${id}/tree`)).json()) as {
        items: { id: string; overrides: number; unreviewed_overrides: number }[];
      };
      const item = tree.items.find(candidate => candidate.id === id)!;
      return [item.overrides, item.unreviewed_overrides];
    };
    const overriding = async () => {
      const root = await created({ variant_definition_id: definitionId });
      const red = await colourOf(root, 'Red');
      const medium = await sizeOf(red, 'M');
      await overridable(description, true);
      await put(root.id, description, 'A jacket');
      await put(medium.id, description, 'Medium jacket');
      return { root, red, medium };
    };

    it('records who confirmed an override and when, and takes it back', async () => {
      const { medium } = await overriding();
      expect(await reviewFor(medium.id)).toBeNull();
      expect(await counts(medium.id)).toEqual([1, 1]);

      expect(await mark(medium.id)).toBe(200);
      const review = await reviewFor(medium.id);
      expect(review?.by?.name).toBe('admin');
      expect(Date.parse(review!.at)).toBeGreaterThan(Date.now() - 60_000);
      expect(await counts(medium.id)).toEqual([1, 0]);

      expect((await call('DELETE', reviewPath(medium.id))).status).toBe(200);
      expect(await reviewFor(medium.id)).toBeNull();
      expect(await counts(medium.id)).toEqual([1, 1]);
    });

    it('ends when the override changes, not when the same value is saved', async () => {
      const { medium } = await overriding();
      await mark(medium.id);
      await put(medium.id, description, 'Medium jacket');
      expect(await reviewFor(medium.id)).not.toBeNull();
      await put(medium.id, description, 'Mid jacket');
      expect(await reviewFor(medium.id)).toBeNull();
      // Changing it back is a change too
      await put(medium.id, description, 'Medium jacket');
      expect(await reviewFor(medium.id)).toBeNull();
      expect(await counts(medium.id)).toEqual([1, 1]);
    });

    it('ends when what it replaces changes, on any level above', async () => {
      const { root, red, medium } = await overriding();
      await mark(medium.id);
      await put(root.id, colour, 'Unrelated');
      expect(await reviewFor(medium.id)).not.toBeNull();
      await put(root.id, description, 'A coat');
      expect(await reviewFor(medium.id)).toBeNull();
      expect(await counts(medium.id)).toEqual([1, 1]);

      await mark(medium.id);
      await put(red.id, description, 'Red coat');
      expect(await reviewFor(medium.id)).toBeNull();
    });

    it('ends when a move changes what it replaces', async () => {
      const { root, medium } = await overriding();
      const blue = await colourOf(root, 'Blue');
      const green = await colourOf(root, 'Green');
      await put(blue.id, description, 'Blue jacket');
      await mark(medium.id);
      const move = (parentId: string) =>
        call('POST', `${base}/entities/${medium.id}/move`, { parent_id: parentId });
      // The new parent passes the same value down
      expect((await move(green.id)).status).toBe(200);
      expect(await reviewFor(medium.id)).not.toBeNull();
      expect((await move(blue.id)).status).toBe(200);
      expect(await reviewFor(medium.id)).toBeNull();
    });

    it('refuses values that override nothing', async () => {
      const { root, red, medium } = await overriding();
      expect(await mark(root.id)).toBe(400);
      expect(await mark(red.id)).toBe(400);
      await put(medium.id, ean, '123');
      expect(await mark(medium.id, ean)).toBe(400);
    });

    it('needs the right to edit', async () => {
      const { medium } = await overriding();
      const now = new Date();
      const user = await db.auth.createUser({
        id: randomUUID(),
        username: 'vera',
        email: null,
        display_name: 'vera',
        auth_provider: 'local',
        password_hash: await argon2PasswordHasher.hash(password),
        is_active: true,
        is_admin: false,
        created_at: now,
        updated_at: now
      });
      await db.workspaces.setMemberRoles('default', user.id, ['viewer'], new Date());
      const viewer = (
        await app.request('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: 'vera', password })
        })
      ).headers
        .getSetCookie()
        .map(c => c.split(';')[0])
        .join('; ');
      const response = await call('POST', reviewPath(medium.id), undefined, viewer);
      expect(response.status).toBe(403);
    });

    it('looks at each locale by itself', async () => {
      for (const code of ['en', 'sv']) {
        await call('POST', `${base}/locales`, { code, label: code });
      }
      const { root, medium } = await overriding();
      const group = await create(`${base}/attribute-groups`, { code: 'texts', label: 'Texts' });
      const slogan = (
        await create(`${base}/attributes`, {
          code: 'slogan',
          label: 'Slogan',
          type: 'text',
          config: {},
          localizable: true,
          overridable: true,
          group_ids: [group.id]
        })
      ).id;
      const type = await call('PATCH', `${base}/entity-types/${typeId}`, {
        base_group_ids: [
          ...(
            (await (await call('GET', `${base}/entity-types/${typeId}`)).json()) as {
              base_group_ids: string[];
            }
          ).base_group_ids,
          group.id
        ]
      });
      expect(type.status).toBe(200);
      const write = async (id: string, locale: string, value: string) =>
        expect(
          (await call('PUT', `${base}/entities/${id}/values/${slogan}/${locale}/*/*`, { value }))
            .status
        ).toBe(200);
      for (const locale of ['en', 'sv']) {
        await write(root.id, locale, `Root ${locale}`);
        await write(medium.id, locale, `Medium ${locale}`);
      }
      await mark(medium.id);
      expect(await counts(medium.id)).toEqual([2, 1]);
      expect(await mark(medium.id, slogan, 'en')).toBe(200);
      // The other locale is still to look at
      expect(await counts(medium.id)).toEqual([2, 1]);
      expect(await mark(medium.id, slogan, 'sv')).toBe(200);
      expect(await counts(medium.id)).toEqual([2, 0]);
      await write(root.id, 'sv', 'Ny');
      expect(await counts(medium.id)).toEqual([2, 1]);
      const inLocale = async (locale: string) =>
        (
          (await (
            await call('GET', `${base}/entities/${medium.id}/values?locale=${locale}&channel=*`)
          ).json()) as { attribute_id: string; review: unknown }[]
        ).find(value => value.attribute_id === slogan)?.review;
      expect(await inLocale('en')).not.toBeNull();
      expect(await inLocale('sv')).toBeNull();
    });
  });

  it('exports the overridden value at the syndication level', async () => {
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'en',
      label: 'English',
      fallback_code: null,
      enabled: true,
      created_at: new Date()
    });
    await db.locales.createChannel({
      workspace_id: 'default',
      code: 'web',
      label: 'Web',
      locale_codes: ['en'],
      catalog_code: null,
      category_trees: [],
      syndication_level: 2,
      currency_codes: [],
      attribute_mappings: [],
      templates: [],
      created_at: new Date()
    });
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const medium = await sizeOf(red, 'M');
    const large = await sizeOf(red, 'L');
    await overridable(description, true);
    await put(root.id, description, 'A jacket');
    await put(red.id, description, 'Red jacket');
    await put(large.id, description, 'Large jacket');

    const items = (await (await call('GET', `${base}/channels/web/export?locale=en`)).json()) as {
      entity_id: string;
      values: Record<string, unknown>;
    }[];
    expect(items.find(item => item.entity_id === medium.id)?.values[description]).toBe(
      'Red jacket'
    );
    expect(items.find(item => item.entity_id === large.id)?.values[description]).toBe(
      'Large jacket'
    );
  });
});

describe('channel export', () => {
  it('exports one product tree as JSON-LD at the channel level, skipping archived branches', async () => {
    const channel = await call('POST', `${base}/channels`, {
      code: 'web',
      label: 'Web',
      syndication_level: 2,
      attribute_mappings: [
        { attribute_id: description, target_field: 'description' },
        { attribute_id: colour, target_field: 'color' },
        { attribute_id: size, target_field: 'size' }
      ],
      templates: [{ target_field: 'name', template: '{description}[ - {colour}][ - {size}]' }]
    });
    expect(channel.status).toBe(201);
    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const medium = await sizeOf(red, 'M');
    const large = await sizeOf(red, 'L');
    const green = await colourOf(root, 'Green');
    const blue = await colourOf(root, 'Blue');
    await sizeOf(blue, 'M');
    const other = await created({});
    expect(
      (await call('PATCH', `${base}/attributes/${description}`, { overridable: true })).status
    ).toBe(200);
    expect((await put(root.id, description, 'Jacket')).status).toBe(200);
    expect((await put(large.id, description, 'Winter jacket')).status).toBe(200);
    expect((await put(other.id, description, 'Other')).status).toBe(200);
    expect(
      (await call('PATCH', `${base}/entities/${blue.id}`, { status: 'archived' })).status
    ).toBe(200);

    const path = (id: string) => `${base}/channels/web/products/${id}/structured-data`;
    const response = await call('GET', path(root.id));
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'ProductGroup',
      name: 'Jacket',
      productGroupID: root.id,
      variesBy: ['https://schema.org/color', 'https://schema.org/size'],
      hasVariant: expect.arrayContaining([
        {
          '@type': 'Product',
          sku: medium.id,
          name: 'Jacket - Red - M',
          description: 'Jacket',
          color: 'Red',
          size: 'M'
        },
        {
          '@type': 'Product',
          sku: large.id,
          name: 'Winter jacket - Red - L',
          description: 'Winter jacket',
          color: 'Red',
          size: 'L'
        },
        {
          '@type': 'Product',
          sku: green.id,
          name: 'Jacket - Green',
          description: 'Jacket',
          color: 'Green'
        }
      ])
    });
    const body = (await (await call('GET', path(root.id))).json()) as { hasVariant: unknown[] };
    expect(body.hasVariant).toHaveLength(3);
    expect((await call('GET', path(medium.id))).status).toBe(404);
    expect((await call('GET', path(root.id), undefined, '')).status).toBe(401);
    expect(await (await call('GET', path(other.id))).json()).toMatchObject({
      '@type': 'Product',
      name: 'Other',
      sku: other.id
    });

    expect((await call('PATCH', `${base}/channels/web`, { syndication_level: null })).status).toBe(
      200
    );
    expect(await (await call('GET', path(root.id))).json()).toMatchObject({
      '@type': 'Product',
      name: 'Jacket',
      sku: root.id
    });
    expect(
      (await call('PATCH', `${base}/entities/${root.id}`, { status: 'archived' })).status
    ).toBe(200);
    expect((await call('GET', path(root.id))).status).toBe(404);
  });

  it('flattens to the level the channel syndicates', async () => {
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'en',
      label: 'English',
      fallback_code: null,
      enabled: true,
      created_at: new Date()
    });
    await db.locales.createChannel({
      workspace_id: 'default',
      code: 'web',
      label: 'Web',
      locale_codes: ['en'],
      catalog_code: null,
      category_trees: [],
      syndication_level: null,
      currency_codes: [],
      attribute_mappings: [],
      templates: [],
      created_at: new Date()
    });

    const root = await created({ variant_definition_id: definitionId });
    const red = await colourOf(root, 'Red');
    const medium = await sizeOf(red, 'M');
    const large = await sizeOf(red, 'L');
    const plain = await created({});
    await put(root.id, description, 'A jacket');
    await put(medium.id, ean, '1');
    await put(large.id, ean, '2');

    const exported = async () =>
      (await (await call('GET', `${base}/channels/web/export?locale=en`)).json()) as {
        entity_id: string;
        level: number;
        values: Record<string, unknown>;
      }[];

    // The root level by default: the root and the entity without variants
    expect((await exported()).map(item => item.entity_id).toSorted()).toEqual(
      [root.id, plain.id].toSorted()
    );

    const update = await call('PATCH', `${base}/channels/web`, {
      syndication_level: 2,
      currency_codes: [],
      attribute_mappings: [],
      templates: []
    });
    expect(await update.json()).toMatchObject({
      code: 'web',
      syndication_level: 2,
      currency_codes: [],
      attribute_mappings: [],
      templates: []
    });
    const items = await exported();
    // The sizes, with what they inherit; the plain root ends above the level and is kept
    expect(items.map(item => item.entity_id).toSorted()).toEqual(
      [medium.id, large.id, plain.id].toSorted()
    );
    expect(items.find(item => item.entity_id === medium.id)?.values).toMatchObject({
      [description]: 'A jacket',
      [ean]: '1',
      [colour]: 'Red',
      [size]: 'M'
    });
    expect(
      (
        await call('PATCH', `${base}/channels/missing`, {
          syndication_level: 1,
          currency_codes: [],
          attribute_mappings: [],
          templates: []
        })
      ).status
    ).toBe(404);
    expect((await call('GET', `${base}/channels/web/export?locale=en`, undefined, '')).status).toBe(
      401
    );
  });
});

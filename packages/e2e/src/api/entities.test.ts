import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drivers, type RunningServer, startServer } from '../support/runningServer';

describe.each(drivers)('API on $driver', ({ driver, skip }) => {
  let server: RunningServer;

  beforeAll(async () => {
    if (!skip) server = await startServer(driver);
  });
  afterAll(async () => {
    await server?.stop();
  });

  it.skipIf(skip)('serves health without signing in', async () => {
    expect(await server.anonymous.health()).toEqual({ status: 'ok' });
  });

  it.skipIf(skip)('rejects a wrong password and anonymous access', async () => {
    await expect(
      server.anonymous.auth.login({ username: 'api-admin', password: 'wrong' })
    ).rejects.toMatchObject({ status: 401 });
    await expect(server.anonymous.entities.list({ workspace: 'default' })).rejects.toMatchObject({
      status: 401
    });
  });

  it.skipIf(skip)('finds the seeded products', async () => {
    const types = await server.api.entityTypes.list({ workspace: 'default' });
    const product = types.find(type => type.code === 'product')!;
    const found = await server.api.entities.search({
      workspace: 'default',
      entity_type_id: product.id,
      q: 'Merino'
    });
    expect(found.items.map(item => item.title)).toEqual(['Merino Crew Sweater']);
  });

  it.skipIf(skip)('signs in the demo members with their workspace permissions', async () => {
    const workspace = 'default';
    const login = async (username: string) => {
      const session = await server.anonymous.auth.login({ username, password: 'Cedar-trail-62' });
      return server.client(session.access_token);
    };

    const manager = await login('demo-workspace-admin');
    expect(await manager.members.list({ workspace })).toHaveLength(4);
    await expect(manager.users.list()).rejects.toMatchObject({ status: 403 });

    const types = await server.api.entityTypes.list({ workspace });
    const product = types.find(type => type.code === 'product')!;
    const editor = await login('demo-editor');
    const created = await editor.entities.create({ workspace, entity_type_id: product.id });
    await editor.entities.delete({ workspace, id: created.id });

    const viewer = await login('demo-viewer');
    expect((await viewer.entities.search({ workspace, entity_type_id: product.id })).total).toBe(
      105
    );
    await expect(
      viewer.entities.create({ workspace, entity_type_id: product.id })
    ).rejects.toMatchObject({
      status: 403
    });

    const attributes = await server.api.attributes.list({ workspace });
    const name = attributes.find(attribute => attribute.code === 'name')!;
    const [retail, trade] = await Promise.all(
      ['Trail Backpack', 'Linen Summer Shirt'].map(q =>
        server.api.entities.search({ workspace, entity_type_id: product.id, q })
      )
    );
    const translator = await login('demo-translator');
    const address = {
      workspace,
      id: retail!.items[0]!.entity.id,
      attribute_id: name.id,
      catalog: '*',
      channel: '*'
    };
    expect(await translator.values.get({ ...address, locale: 'sv-SE' })).toMatchObject({
      value: 'Vandringsryggsäck 30 l'
    });
    await expect(translator.values.get({ ...address, locale: 'en' })).rejects.toMatchObject({
      status: 403
    });
    await expect(
      translator.entities.get({ workspace, id: trade!.items[0]!.entity.id })
    ).rejects.toMatchObject({
      status: 404
    });
  });

  it.skipIf(skip)('serves the seeded product images and thumbnails', async () => {
    const workspace = 'default';
    const { items, total } = await server.api.assets.list({ workspace });
    expect(total).toBe(4);

    const types = await server.api.entityTypes.list({ workspace });
    const { items: products } = await server.api.entities.search({
      workspace,
      entity_type_id: types.find(type => type.code === 'product')!.id,
      q: 'Trail Backpack'
    });
    const links = await server.api.entityAssets.list({ workspace, id: products[0]!.entity.id });
    expect(links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'main',
          alt: { en: expect.any(String), 'sv-SE': expect.any(String) }
        }),
        expect.objectContaining({ role: 'gallery' })
      ])
    );

    const session = await server.anonymous.auth.login({
      username: 'demo-viewer',
      password: 'Cedar-trail-62'
    });
    for (const asset of items) {
      for (const [path, contentType] of [
        ['file', 'image/jpeg'],
        ['thumbnail', 'image/webp']
      ]) {
        const response = await fetch(
          `${server.url}/api/workspaces/${workspace}/assets/${asset.id}/${path}`,
          {
            headers: { authorization: `Bearer ${session.access_token}` }
          }
        );
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe(contentType);
        expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
      }
    }
  });

  it.skipIf(skip)('creates, updates and deletes a record', async () => {
    const types = await server.api.entityTypes.list({ workspace: 'default' });
    const product = types.find(type => type.code === 'product')!;

    const created = await server.api.entities.create({
      workspace: 'default',
      entity_type_id: product.id
    });
    expect(created.status).toBe('draft');

    const updated = await server.api.entities.update({
      workspace: 'default',
      id: created.id,
      status: 'active'
    });
    expect(updated.status).toBe('active');

    await server.api.entities.delete({ workspace: 'default', id: created.id });
    await expect(
      server.api.entities.get({ workspace: 'default', id: created.id })
    ).rejects.toMatchObject({ status: 404 });
  });

  it.skipIf(skip)('keeps an assortment per catalog and filters records by it', async () => {
    const types = await server.api.entityTypes.list({ workspace: 'default' });
    const product = types.find(type => type.code === 'product')!;
    await server.api.catalogs.create({ workspace: 'default', code: 'sweden', label: 'Sweden' });

    const created = await server.api.entities.create({
      workspace: 'default',
      entity_type_id: product.id,
      catalog_codes: ['sweden']
    });
    const inSweden = await server.api.entities.search({
      workspace: 'default',
      entity_type_id: product.id,
      catalog: 'sweden'
    });
    expect(inSweden.items.map(item => item.entity.id)).toEqual([created.id]);

    await expect(
      server.api.catalogs.delete({ workspace: 'default', catalog: 'sweden' })
    ).rejects.toMatchObject({ status: 409 });

    await server.api.assortment.remove({
      workspace: 'default',
      id: created.id,
      catalog: 'sweden'
    });
    await server.api.catalogs.delete({ workspace: 'default', catalog: 'sweden' });
    await server.api.entities.delete({ workspace: 'default', id: created.id });
  });

  it.skipIf(skip)(
    'writes one audit entry and history version for concurrent identical adds',
    async () => {
      const workspace = 'default';
      const types = await server.api.entityTypes.list({ workspace });
      const product = types.find(type => type.code === 'product')!;
      const { id } = await server.api.entities.create({ workspace, entity_type_id: product.id });
      const { code } = await server.api.catalogs.create({
        workspace,
        code: 'concurrent_add',
        label: 'Concurrent add'
      });

      const input = { workspace, id, catalog_code: code };
      const added = await Promise.all([
        server.api.assortment.add(input),
        server.api.assortment.add(input)
      ]);
      expect(added.map(catalog => catalog.code)).toEqual([code, code]);
      expect(
        (await server.api.assortment.list({ workspace, id })).map(catalog => catalog.code)
      ).toEqual([code]);

      const { items: updates } = await server.api.audit.list({
        workspace,
        target_id: id,
        action: 'update'
      });
      expect(updates).toMatchObject([
        { old_value: { catalog_codes: [] }, new_value: { catalog_codes: [code] } }
      ]);
      const { items: versions } = await server.api.history.list({ workspace, id });
      expect(versions).toHaveLength(2); // Creation and one membership change
      expect(versions[0]?.sequence).toBe(updates[0]?.sequence);
    }
  );

  it.skipIf(skip)('records consistent snapshots for concurrent adds and removals', async () => {
    const workspace = 'default';
    const types = await server.api.entityTypes.list({ workspace });
    const product = types.find(type => type.code === 'product')!;
    const [existing, incoming] = await Promise.all([
      server.api.catalogs.create({
        workspace,
        code: 'concurrent_remove',
        label: 'Concurrent remove'
      }),
      server.api.catalogs.create({
        workspace,
        code: 'concurrent_incoming',
        label: 'Concurrent incoming'
      })
    ]);
    const { id } = await server.api.entities.create({
      workspace,
      entity_type_id: product.id,
      catalog_codes: [existing.code]
    });

    await Promise.all([
      server.api.assortment.add({ workspace, id, catalog_code: incoming.code }),
      server.api.assortment.remove({ workspace, id, catalog: existing.code })
    ]);

    const finalCodes = (await server.api.assortment.list({ workspace, id })).map(
      catalog => catalog.code
    );
    expect(finalCodes).toEqual([incoming.code]);
    const { items: updates } = await server.api.audit.list({
      workspace,
      target_id: id,
      action: 'update'
    });
    expect(updates).toHaveLength(2);
    const [later, earlier] = updates;
    expect(earlier?.old_value).toMatchObject({ catalog_codes: [existing.code] });
    expect(later?.old_value).toEqual(earlier?.new_value);
    expect(later?.new_value).toMatchObject({ catalog_codes: finalCodes });
    const { items: versions } = await server.api.history.list({ workspace, id });
    expect(versions).toHaveLength(3);
    expect(versions.slice(0, 2).map(version => version.sequence)).toEqual(
      updates.map(update => update.sequence)
    );
  });
});

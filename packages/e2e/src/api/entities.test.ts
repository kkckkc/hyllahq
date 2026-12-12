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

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
});

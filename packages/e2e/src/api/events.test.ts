import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drivers, type RunningServer, startServer } from '../support/runningServer';

describe.each(drivers)('change feed on $driver', ({ driver, skip }) => {
  let server: RunningServer;

  beforeAll(async () => {
    if (!skip) server = await startServer(driver);
  });
  afterAll(async () => {
    await server?.stop();
  });

  it.skipIf(skip)('lists what changed after a position, and nothing more', async () => {
    const workspace = 'default';
    const { position: start } = await server.api.events.head({ workspace });
    const types = await server.api.entityTypes.list({ workspace });
    const product = types.find(type => type.code === 'product')!;
    const created = await server.api.entities.create({ workspace, entity_type_id: product.id });
    await server.api.entities.update({ workspace, id: created.id, status: 'active' });

    const page = await server.api.events.list({ workspace, after: start, limit: 100 });
    expect(page.has_more).toBe(false);
    expect(page.position).toBe(page.head);
    expect(
      page.events.filter(event => event.subject.id === created.id).map(event => event.type)
    ).toEqual(['record.created', 'record.updated']);

    const after = await server.api.events.list({ workspace, after: page.position, limit: 100 });
    expect(after.events).toEqual([]);
  });
});

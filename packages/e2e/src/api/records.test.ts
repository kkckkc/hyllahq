import { beforeAll, describe, expect, it } from 'vitest';
import { drivers, type RunningServer, connectServer } from '../support/runningServer';

describe.each(drivers)('bulk API on $driver', ({ driver, skip }) => {
  let server: RunningServer;

  beforeAll(async () => {
    if (!skip) server = await connectServer(driver);
  });

  it.skipIf(skip)('serves the OpenAPI document without signing in', async () => {
    const response = await fetch(`${server.url}/api/openapi.json`);
    const spec = (await response.json()) as { paths: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(spec.paths).toHaveProperty(['/workspaces/{workspace}/records/bulk']);
  });

  it.skipIf(skip)('syncs records through a service account token', async () => {
    const workspace = 'default';
    const types = await server.api.entityTypes.list({ workspace });
    const product = types.find(type => type.code === 'product')!;
    await server.api.identifierTypes.create({
      workspace,
      entity_type_id: product.id,
      code: 'e2e',
      label: 'E2E',
      format: 'text'
    });
    const attributes = await server.api.attributes.list({ workspace });
    const text = attributes.find(attribute => attribute.type === 'text' && !attribute.localizable)!;

    const account = await server.api.serviceAccounts.create({
      workspace,
      display_name: 'ERP',
      roles: ['editor']
    });
    const { token } = await server.api.serviceAccounts.createToken({
      workspace,
      id: account.id,
      name: 'Sync',
      capabilities: ['workspace.view', 'data.view', 'data.edit']
    });
    const erp = server.client(token);

    // Where the feed stands before the system writes anything
    const { position } = await erp.records.list({ workspace, limit: 1 });

    const records = ['E2E-1', 'E2E-2'].map(id => ({
      ref: id,
      match: { identifier: { system: 'e2e', id } },
      create: { entity_type_id: product.id },
      values: [{ attribute_id: text.id, value: `From ERP ${id}` }]
    }));
    const written = await erp.records.bulk({ workspace, records });
    expect(written.counts).toMatchObject({ created: 2, error: 0 });
    // Sending the same call again changes nothing
    const again = await erp.records.bulk({ workspace, records });
    expect(again.counts).toMatchObject({ unchanged: 2 });

    const read = await erp.records.lookup({
      workspace,
      match: [{ identifier: { system: 'e2e', id: 'E2E-2' } }]
    });
    expect(read.items[0]?.values).toContainEqual(
      expect.objectContaining({ attribute_id: text.id, value: 'From ERP E2E-2' })
    );

    const feed = await erp.events.list({ workspace, after: position });
    const created = feed.events.filter(event => event.type === 'record.created');
    expect(created).toHaveLength(2);
    expect(created[0]?.actor).toBe(account.id);

    // A deactivated account's token stops working
    await server.api.serviceAccounts.update({ workspace, id: account.id, is_active: false });
    await expect(erp.records.list({ workspace })).rejects.toMatchObject({ status: 401 });
  });
});

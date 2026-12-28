import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDeliveryJob } from '../../../server/src/domain/deliveries/deliveryJob';
import { startFakeSpApi } from '../../../server/src/domain/deliveries/amazon/testing/fakeSpApi';
import { amazonPort, e2eEnv } from '../support/env';

/** Runs the queued delivery, and tells which record it sent first. */
const deliver = async (targetId: string) => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [createDeliveryJob(db, loadServerConfig(e2eEnv))],
    id: 'amazon-e2e',
    name: 'Amazon test worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 120_000,
    shutdownTimeoutMs: 1_000
  });
  try {
    await server.poll();
    await server.idle();
    const [item] = await db.deliveries.listAmazonItems(targetId);
    return item === undefined ? null : await db.entities.getEntity('default', item.entity_id);
  } finally {
    await db.core.close();
  }
};

/** Takes away the target and what it was refused, which would keep records out of later releases. */
const cleanUp = async (targetId: string) => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  try {
    for (const item of await db.deliveries.listAmazonItems(targetId)) {
      for (const id of item.rejection_ids) await db.rejections.deleteRejection('default', id);
    }
    const updates = await db.jobs.getScheduleByName(`delivery-fast:${targetId}`);
    if (updates !== null) await db.jobs.deleteSchedule(updates.id);
    await db.deliveries.deleteTarget('default', 'web', targetId);
  } finally {
    await db.core.close();
  }
};

test('lists on Amazon and shows what it refuses on the record', async ({ page }) => {
  test.setTimeout(180_000);
  const fake = await startFakeSpApi(amazonPort);
  fake.refused.set('*', [
    {
      code: '90220',
      message: 'The brand is not approved',
      severity: 'ERROR',
      attributeNames: ['item_name']
    }
  ]);
  let targetId: string | undefined;
  try {
    await page.goto('/default/channels/web');
    const deliveries = page.getByRole('button', { name: 'Deliveries', exact: true });
    await deliveries.click();
    await page.getByRole('button', { name: 'New delivery target' }).click();
    const creator = page.getByRole('dialog', { name: 'New delivery target' });
    await creator.getByRole('textbox', { name: 'Name', exact: true }).fill('Amazon DE');
    await creator.getByRole('combobox', { name: 'Format' }).selectOption('amazon_listings');
    await creator.getByRole('radio', { name: /^Live data/ }).check();
    await creator.getByRole('textbox', { name: 'Locale' }).fill('en');
    await creator.getByRole('combobox', { name: 'Marketplace' }).selectOption({ label: 'Germany' });
    await creator.getByRole('textbox', { name: 'Seller id' }).fill('SELLER');
    await creator.getByRole('textbox', { name: 'Client id of the application' }).fill('client');
    await creator.getByLabel('Client secret').fill('secret');
    await creator.getByLabel('Refresh token').fill('refresh');
    await creator.getByRole('button', { name: 'Save' }).click();
    await expect(creator).toBeHidden();

    const target = page.getByRole('row').filter({ hasText: 'Amazon DE' });
    await target.getByRole('button', { name: 'Edit' }).click();
    const editor = page.getByRole('dialog', { name: 'Amazon DE' });
    await editor.getByRole('textbox', { name: 'Search product types' }).fill('bag');
    await editor.getByRole('button', { name: 'Search', exact: true }).click();
    await editor.getByRole('button', { name: 'Add Luggage' }).click();
    await editor.getByRole('button', { name: 'Add required attributes' }).click();
    await editor.getByRole('combobox', { name: 'Source' }).selectOption('text');
    await editor.getByRole('textbox', { name: 'Fixed text' }).fill('Gear');
    const updates = editor.getByRole('checkbox', { name: 'Send changes every 5 minutes' });
    // There is nothing to update until a price or stock field is chosen
    await expect(updates).toBeHidden();
    const stock = editor.getByRole('combobox', { name: 'Stock quantity from' });
    const stockField = (await stock.locator('option').nth(1).getAttribute('value'))!;
    await stock.selectOption(stockField);
    await updates.check();
    await expect(
      editor.getByRole('combobox', { name: 'Fields that identify the record' })
    ).toBeHidden();
    await editor.getByRole('combobox', { name: 'Fields to update' }).selectOption(stockField);
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();

    const api = '/api/workspaces/default/channels/web/deliveries';
    const targets = (await (await page.request.get(api)).json()) as {
      id: string;
      name: string;
      fast_path: unknown;
    }[];
    const { id, fast_path } = targets.find(item => item.name === 'Amazon DE')!;
    expect(fast_path).toEqual({ fields: [stockField], key_fields: [] });
    targetId = id;

    await target.getByRole('button', { name: 'Deliver now' }).click();
    let record: Awaited<ReturnType<typeof deliver>> = null;
    await expect
      .poll(
        async () => {
          record = await deliver(id);
          return record;
        },
        { timeout: 120_000 }
      )
      .not.toBeNull();

    const sent = record!;
    await page.goto(`/default/catalog/${sent.entity_type_id}/${sent.id}`);
    await page.getByRole('link', { name: /^Readiness/ }).click();
    await page.getByRole('navigation', { name: 'Channels' }).getByText('Web shop').click();
    const amazon = page.getByRole('region', { name: 'Amazon' });
    await expect(amazon.getByText('Refused').first()).toBeVisible();
    await expect(amazon.getByText('item_name: The brand is not approved').first()).toBeVisible();
  } finally {
    await fake.close();
    if (targetId !== undefined) await cleanUp(targetId);
  }
});

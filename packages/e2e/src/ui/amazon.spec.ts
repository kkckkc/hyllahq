import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDeliveryJob } from '../../../server/src/domain/deliveries/deliveryJob';
import { startFakeSpApi } from '../../../server/src/domain/deliveries/amazon/testing/fakeSpApi';
import { pickOption } from '../support/dropdown';
import { amazonPort, e2eEnv } from '../support/env';
import { createTarget, editTarget, fileForm, saveFile } from '../support/targets';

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
    await createTarget(page, 'Amazon DE', {
      updates: /^By hand/,
      destination: async form => {
        await pickOption(form.getByRole('combobox', { name: 'Format' }), 'Amazon listings');
        await pickOption(form.getByRole('combobox', { name: 'Marketplace' }), 'Germany');
        await form.getByRole('textbox', { name: 'Seller id' }).fill('SELLER');
        await form.getByRole('textbox', { name: 'Client id of the application' }).fill('client');
        await form.getByLabel('Client secret').fill('secret');
        await form.getByLabel('Refresh token').fill('refresh');
      }
    });

    const updates = fileForm(page).getByRole('checkbox', {
      name: 'Send changes every 5 minutes'
    });
    // There is nothing to update until a price or stock field is chosen
    await expect(updates).toBeHidden();
    await editTarget(page, 'Destination', async editor => {
      await editor.getByRole('textbox', { name: 'Search product types' }).fill('bag');
      await editor.getByRole('button', { name: 'Search', exact: true }).click();
      await editor.getByRole('button', { name: 'Add Luggage' }).click();
      await editor.getByRole('button', { name: 'Add required attributes' }).click();
      await pickOption(editor.getByRole('combobox', { name: 'Source' }), 'Fixed text');
      await editor.getByRole('textbox', { name: 'Fixed text' }).fill('Gear');
      await editor.getByRole('combobox', { name: 'Stock quantity from' }).click();
      await page.getByRole('option').nth(1).click();
    });
    await updates.check();
    await expect(
      fileForm(page).getByRole('combobox', { name: 'Fields that identify the record' })
    ).toBeHidden();
    // The stock field is the only one to choose
    const updated = fileForm(page).getByRole('combobox', { name: 'Fields to update' });
    await expect(updated.locator('option')).toHaveCount(2);
    const stockField = await updated.locator('option').nth(1).getAttribute('value');
    await updated.selectOption(stockField);
    await saveFile(page);

    const api = '/api/workspaces/default/channels/web/deliveries';
    const targets = (await (await page.request.get(api)).json()) as {
      id: string;
      name: string;
      fast_path: unknown;
    }[];
    const { id, fast_path } = targets.find(item => item.name === 'Amazon DE')!;
    expect(fast_path).toEqual({ fields: [stockField], key_fields: [] });
    targetId = id;

    await page.getByRole('button', { name: 'Deliver now' }).click();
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

import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDeliveryJob } from '../../../server/src/domain/deliveries/deliveryJob';
import { e2eEnv } from '../support/env';

const GTIN = '7300000000011';

/** Runs the queued delivery, and tells which record it sent. */
const deliver = async (targetId: string) => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [createDeliveryJob(db, loadServerConfig(e2eEnv))],
    id: 'gdsn-e2e',
    name: 'GDSN test worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  try {
    await server.poll();
    await server.idle();
    const [item] = await db.deliveries.listGdsnItems(targetId);
    return item === undefined ? null : await db.entities.getEntity('default', item.entity_id);
  } finally {
    await db.core.close();
  }
};

/** Takes away the target and what was refused, which would keep the record out of later releases. */
const cleanUp = async (targetId: string) => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  try {
    for (const item of await db.deliveries.listGdsnItems(targetId)) {
      for (const id of item.rejection_ids) await db.rejections.deleteRejection('default', id);
    }
    await db.deliveries.deleteTarget('default', 'web', targetId);
  } finally {
    await db.core.close();
  }
};

test('sends to a data pool and shows its answer on the record', async ({ page }) => {
  await page.goto('/default/channels');
  await page
    .getByRole('row')
    .filter({ hasText: 'Web shop' })
    .getByRole('button', { name: 'Deliveries' })
    .click();
  await page.getByRole('button', { name: 'New delivery target' }).click();
  const editor = page.getByRole('dialog', { name: 'New delivery target' });
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Data pool');
  await editor.getByRole('combobox', { name: 'Format' }).selectOption('gdsn_xml');
  await editor.getByRole('textbox', { name: 'Locale' }).fill('en');
  await editor
    .getByRole('textbox', { name: 'GLN of the information provider' })
    .fill('7300000000004');
  await editor.getByRole('textbox', { name: 'Name of the information provider' }).fill('Acme');
  await editor.getByRole('textbox', { name: 'GLN of the data pool' }).fill('7300000000028');
  await editor.getByRole('textbox', { name: 'Target market' }).fill('752');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();

  const api = '/api/workspaces/default/channels/web/deliveries';
  const targets = (await (await page.request.get(api)).json()) as { id: string; name: string }[];
  const { id } = targets.find(target => target.name === 'Data pool')!;
  try {
    // The demo records have no GTIN, so the layout gives all of them one, and one is sent
    const columns = Object.entries({
      gtin: GTIN,
      brand_name: 'Acme',
      functional_name: 'Gear',
      description_short: 'Outdoor gear',
      trade_item_unit_descriptor: 'BASE_UNIT_OR_EACH',
      gpc_brick: '10000159'
    }).map(([name, value]) => ({ name, source: { type: 'text', value } }));
    expect(
      (await page.request.patch(`${api}/${id}`, { data: { output_template: columns } })).ok()
    ).toBe(true);

    const target = page.getByRole('row').filter({ hasText: 'Data pool' });
    await target.getByRole('button', { name: 'Deliver now' }).click();
    let record: Awaited<ReturnType<typeof deliver>> = null;
    await expect
      .poll(async () => {
        record = await deliver(id);
        return record;
      })
      .not.toBeNull();

    await target.getByLabel('Upload response').setInputFiles({
      name: 'answer.xml',
      mimeType: 'application/xml',
      buffer: Buffer.from(`<catalogueItemConfirmation>
        <catalogueItemConfirmationState>
          <catalogueItemConfirmationStateCode>REJECTED</catalogueItemConfirmationStateCode>
          <recipientGLN>7300000000035</recipientGLN>
        </catalogueItemConfirmationState>
        <catalogueItemReference><gtin>${GTIN}</gtin></catalogueItemReference>
        <catalogueItemConfirmationStatusDetail><catalogueItemConfirmationStatus>
          <confirmationStatusCode>C1</confirmationStatusCode>
          <confirmationStatusCodeDescription>Too heavy for the shelf</confirmationStatusCodeDescription>
        </catalogueItemConfirmationStatus></catalogueItemConfirmationStatusDetail>
      </catalogueItemConfirmation>`)
    });
    await expect(page.getByText('1 records rejected')).toBeVisible();

    const sent = record!;
    await page.goto(`/default/catalog/${sent.entity_type_id}/${sent.id}`);
    await page.getByRole('link', { name: /^Readiness/ }).click();
    await page.getByRole('navigation', { name: 'Channels' }).getByText('Web shop').click();
    const pool = page.getByRole('region', { name: 'Data pool' });
    await expect(pool.getByText('Rejected').first()).toBeVisible();
    await expect(pool.getByText('C1: Too heavy for the shelf')).toBeVisible();
  } finally {
    await cleanUp(id);
  }
});

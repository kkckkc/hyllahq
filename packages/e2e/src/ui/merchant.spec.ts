import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import type { DatabaseAdapter } from '../../../server/src/db/database';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDeliveryJob } from '../../../server/src/domain/deliveries/deliveryJob';
import { createMerchantStatusJob } from '../../../server/src/domain/deliveries/merchant/merchantStatusJob';
import {
  SERVICE_ACCOUNT,
  startFakeMerchantApi
} from '../../../server/src/domain/deliveries/merchant/testing/fakeMerchantApi';
import { createPublicationJob } from '../../../server/src/domain/releases/publicationJob';
import { enqueueJob } from '../../../server/src/domain/jobs/enqueueJob';
import { e2eEnv, merchantPort } from '../support/env';

const withDatabase = async <T>(work: (db: DatabaseAdapter) => Promise<T>) => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  try {
    return await work(db);
  } finally {
    await db.core.close();
  }
};

/** Runs one of the jobs that are queued for Merchant Center. */
const work = async (db: DatabaseAdapter) => {
  const config = loadServerConfig(e2eEnv);
  const server = createJobServer({
    db,
    definitions: [
      createDeliveryJob(db, config),
      createMerchantStatusJob(db, config),
      createPublicationJob(db, config)
    ],
    id: 'merchant-e2e',
    name: 'Merchant test worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 120_000,
    shutdownTimeoutMs: 1_000
  });
  await server.poll();
  await server.idle();
};

const itemsOf = (targetId: string) => withDatabase(db => db.deliveries.listMerchantItems(targetId));

/** Asks the fake how the products stand, until the answer is in. */
const check = async (targetId: string, status: string) => {
  await withDatabase(db =>
    enqueueJob(
      db,
      createMerchantStatusJob(db, loadServerConfig(e2eEnv)),
      { target_id: targetId },
      { workspaceId: 'default' }
    )
  );
  await expect
    .poll(
      async () => {
        await withDatabase(work);
        return (await itemsOf(targetId)).every(item => item.status === status);
      },
      { timeout: 60_000 }
    )
    .toBe(true);
};

/** Takes away the target and what it was refused, which would keep records out of later releases. */
const cleanUp = (targetId: string) =>
  withDatabase(async db => {
    for (const item of await db.deliveries.listMerchantItems(targetId)) {
      for (const id of item.rejection_ids) await db.rejections.deleteRejection('default', id);
    }
    await db.deliveries.deleteTarget('default', 'web', targetId);
  });

const newTarget = (name: string, key: string, more: Record<string, unknown> = {}) => ({
  name,
  method: 'google_merchant',
  format: 'google_merchant',
  locale: 'en',
  secret: JSON.stringify({ client_email: SERVICE_ACCOUNT, private_key: key }),
  output_template: Object.entries({
    title: 'A product',
    description: 'About it',
    link: 'https://shop.example/p',
    image_link: 'https://shop.example/p.jpg',
    availability: 'in_stock',
    price: '10.00 EUR'
  }).map(([column, value]) => ({ name: column, source: { type: 'text', value } })),
  merchant: {
    merchant_id: '42',
    data_source: 'accounts/42/dataSources/7',
    content_language: 'en',
    feed_label: 'DE'
  },
  ...more
});

const newKey = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  }).privateKey;

test('releases a product to Google and shows on the release what Google refuses', async ({
  page
}) => {
  test.setTimeout(120_000);
  const fake = await startFakeMerchantApi(merchantPort);
  const name = `Merchant ${randomUUID().slice(0, 8)}`;
  let targetId: string | undefined;
  try {
    const created = await page.request.post('/api/workspaces/default/channels/web/deliveries', {
      data: newTarget(name, newKey(), { follows: 'releases' })
    });
    expect(created.ok(), await created.text()).toBe(true);
    targetId = ((await created.json()) as { id: string }).id;

    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
    await page.getByRole('button', { name: 'Release' }).click();
    await page.getByRole('menuitem', { name: 'Create release' }).click();
    const creation = page.getByRole('dialog', { name: 'Create release' });
    await creation.getByRole('textbox', { name: 'Name' }).fill('Merchant release');
    await creation.getByRole('checkbox', { name }).check();
    await creation.getByRole('button', { name: 'Create', exact: true }).click();
    const main = page.getByRole('main');
    await expect(main.getByText('Checking products', { exact: true })).toBeVisible();
    const confirm = main.getByRole('button', { name: 'Confirm publication' });
    await expect
      .poll(async () => {
        await withDatabase(work);
        return confirm.count();
      })
      .toBe(1);
    expect(fake.calls).toEqual([]);

    fake.refused.set('*', [{ field: 'productAttributes.title', description: 'Too vague' }]);
    await confirm.click();
    const refusals = main.getByRole('region', { name: 'Refused by the receiver' });
    await expect
      .poll(
        async () => {
          await withDatabase(work);
          return refusals.count();
        },
        { timeout: 60_000 }
      )
      .toBe(1);
    await expect(refusals.getByText(/Too vague/).first()).toBeVisible();
  } finally {
    await fake.close();
    if (targetId !== undefined) await cleanUp(targetId);
  }
});

test('shows what Google disapproves after a delivery, until it clears', async ({ page }) => {
  test.setTimeout(180_000);
  const fake = await startFakeMerchantApi(merchantPort);
  fake.paging.size = 250;
  const name = `Merchant ${randomUUID().slice(0, 8)}`;
  let targetId: string | undefined;
  try {
    const created = await page.request.post('/api/workspaces/default/channels/web/deliveries', {
      data: newTarget(name, newKey())
    });
    expect(created.ok(), await created.text()).toBe(true);
    const { id } = (await created.json()) as { id: string };
    targetId = id;

    const openTarget = async () => {
      await page.goto('/default/channels/web');
      await page.getByRole('button', { name: 'Deliveries', exact: true }).click();
      return page.getByRole('row').filter({ hasText: name });
    };
    await (await openTarget()).getByRole('button', { name: 'Deliver now' }).click();
    await expect
      .poll(
        async () => {
          await withDatabase(work);
          return (await itemsOf(id)).length;
        },
        { timeout: 120_000 }
      )
      .toBeGreaterThan(0);

    fake.statuses.set('*', {
      destinationStatuses: [{ disapprovedCountries: ['DE'] }],
      itemLevelIssues: [
        {
          code: 'image_link_broken',
          severity: 'DISAPPROVED',
          attribute: 'image link',
          description: 'The image cannot be fetched',
          applicableCountries: ['DE']
        }
      ]
    });
    await check(id, 'issues');
    const [item] = await itemsOf(id);
    const record = (await withDatabase(db => db.entities.getEntity('default', item!.entity_id)))!;
    const openReadiness = async () => {
      await page.goto(`/default/catalog/${record.entity_type_id}/${record.id}`);
      await page.getByRole('link', { name: /^Readiness/ }).click();
      await page.getByRole('navigation', { name: 'Channels' }).getByText('Web shop').click();
      return page.getByRole('region', { name: 'Google Merchant Center' });
    };
    const refused = await openReadiness();
    await expect(refused.getByText('Has problems').first()).toBeVisible();
    await expect(
      refused.getByText('image_link: The image cannot be fetched (DE)').first()
    ).toBeVisible();

    await (await openTarget()).getByRole('button', { name: 'History' }).click();
    const history = page.getByRole('dialog', { name });
    await history.getByRole('button', { name: /reject/i }).click();
    await expect(
      history.getByText('Disapproved by the receiver: The image cannot be fetched').first()
    ).toBeVisible();

    fake.statuses.set('*', { destinationStatuses: [{ approvedCountries: ['DE'] }] });
    await check(id, 'accepted');
    const accepted = await openReadiness();
    await expect(accepted.getByText('Accepted').first()).toBeVisible();
    await expect(accepted.getByText('The image cannot be fetched')).toHaveCount(0);
  } finally {
    await fake.close();
    if (targetId !== undefined) await cleanUp(targetId);
  }
});

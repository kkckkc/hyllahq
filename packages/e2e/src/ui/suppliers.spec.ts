import { expect, test } from '@playwright/test';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { e2eEnv } from '../support/env';

test('sets up a supplier and opens a data request', async ({ page }) => {
  await page.goto('/default/settings/suppliers');
  await page.getByRole('button', { name: 'New supplier' }).click();
  const dialog = page.getByRole('dialog', { name: 'New supplier' });
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Acme Outdoor');
  await dialog.getByRole('textbox', { name: 'Code', exact: true }).fill('acme-outdoor');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Acme Outdoor' })).toBeVisible();
  await expect(page.getByText('supplier:acme-outdoor')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Records' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'People' })).toBeVisible();

  await page.getByRole('button', { name: 'New data request' }).click();
  const request = page.getByRole('dialog', { name: 'New data request' });
  await expect(request.getByRole('checkbox', { name: 'Brand' })).toBeVisible();
  // Nothing can be asked for before something is chosen
  await expect(request.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
  await request.getByRole('button', { name: 'Cancel' }).click();

  // A supplier without records has nothing to ask for
  await page.getByRole('link', { name: 'All suppliers' }).click();
  await expect(page.getByRole('cell', { name: 'Acme Outdoor' })).toBeVisible();
});

test('has no portal for someone who belongs to no supplier', async ({ page }) => {
  const response = await page.request.get('/api/supplier/requests');
  expect(response.status()).toBe(403);
});

test('previews a populated request template and sends valid rows for review', async ({
  page,
  browser
}) => {
  const base = '/api/workspaces/default';
  const suffix = Date.now().toString();
  const credentials = { username: `file-supplier-${suffix}`, password: 'orange-kettle-42' };
  const user = await page.request.post('/api/users', { data: credentials });
  await expect(user).toBeOK();
  const { id: userId } = await user.json();
  const supplier = await page.request.post(`${base}/suppliers`, {
    data: { name: 'File Supplier', code: `file-${suffix}` }
  });
  await expect(supplier).toBeOK();
  const { id: supplierId } = await supplier.json();
  const types = (await (await page.request.get(`${base}/entity-types`)).json()) as {
    id: string;
    code: string;
  }[];
  const attributes = (await (await page.request.get(`${base}/attributes`)).json()) as {
    id: string;
    code: string;
  }[];
  const created = await page.request.post(`${base}/entities`, {
    data: { entity_type_id: types.find(type => type.code === 'product')!.id }
  });
  await expect(created).toBeOK();
  const { id: recordId } = await created.json();
  const brand = attributes.find(attribute => attribute.code === 'brand')!;
  await expect(
    await page.request.put(`${base}/suppliers/${supplierId}/products`, {
      data: { entity_ids: [recordId] }
    })
  ).toBeOK();
  const request = await page.request.post(`${base}/suppliers/${supplierId}/requests`, {
    data: { name: 'Upload product data', attribute_ids: [brand.id] }
  });
  await expect(request).toBeOK();
  const { id: requestId } = await request.json();

  // Supplier membership normally comes from an emailed invitation. Seed the membership
  // in the isolated E2E database so this test can sign in as the supplier.
  const db = createSqliteDatabase(e2eEnv.SQLITE_PATH!);
  try {
    await db.suppliers.addSupplierUser(supplierId, userId, new Date());
  } finally {
    await db.core.close();
  }

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const portal = await context.newPage();
    await expect(await portal.request.post('/api/auth/login', { data: credentials })).toBeOK();
    await portal.goto(`/supplier/requests/${requestId}`);
    const upload = portal.getByRole('region', { name: 'Upload a file' });
    await expect(upload).toBeVisible();
    const download = portal.waitForEvent('download');
    await upload.getByRole('button', { name: 'Download template' }).click();
    expect((await download).suggestedFilename()).toMatch(/\.csv$/);

    await upload.getByLabel('Choose file').setInputFiles({
      name: 'template.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        `id,title,brand\n${recordId},New product,Acme\nnot-requested,Other,Other\n`
      )
    });
    await upload.getByRole('button', { name: 'Preview file' }).click();
    await expect(upload.getByText('1 ready · 1 invalid · 0 skipped')).toBeVisible();
    await expect(upload.getByText('Record not found in this request')).toBeVisible();
    await upload.getByRole('button', { name: 'Send valid rows for review' }).click();
    await expect(upload.getByText('1 sent for review · 0 failed to send')).toBeVisible();
    await expect(portal.getByText('Waiting for review').last()).toBeVisible();
    const detail = await (await portal.request.get(`/api/supplier/requests/${requestId}`)).json();
    expect(detail).toMatchObject({
      sent_count: 1,
      products: [{ submission: { status: 'pending' } }]
    });
  } finally {
    await context.close();
  }
});

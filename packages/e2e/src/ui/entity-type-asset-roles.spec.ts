import { expect, test } from '@playwright/test';

test('limits the asset roles of an entity type and lists the links that no longer fit', async ({
  page
}) => {
  const base = '/api/workspaces/default';
  const post = async <T = { id: string }>(path: string, options: Record<string, unknown>) => {
    const response = await page.request.post(`${base}/${path}`, options);
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as T;
  };
  const type = await post('entity-types', {
    data: { code: 'e2e_accessory', label: 'E2E accessory' }
  });
  const record = await post('entities', { data: { entity_type_id: type.id } });
  const recordPage = `/default/catalog/${type.id}/${record.id}?tab=assets`;

  // A new type takes no assets
  await page.goto(recordPage);
  await expect(page.getByText('take no assets until asset roles are chosen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Link from library' })).toBeDisabled();
  await page.getByRole('link', { name: 'Open the entity type' }).click();

  // The record page has a tab of the same name, so the entity type has to be there first
  const openAssets = async () => {
    await expect(page.getByRole('region', { name: 'Record display' })).toBeVisible();
    await page.getByRole('tab', { name: 'Assets' }).click();
  };
  await openAssets();
  const roles = page.getByRole('region', { name: 'Asset roles' });
  await roles.getByRole('checkbox', { name: 'Certificate: Documents' }).click();
  await roles.getByRole('checkbox', { name: 'Test report: Documents' }).click();
  await page.getByRole('button', { name: 'Save entity type' }).click();
  await expect(page.getByRole('button', { name: 'Discard' })).toBeHidden();

  await page.goto(recordPage);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Upload to/ }).click();
  await (await chooser).setFiles({
    name: 'e2e-accessory.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7 e2e accessory')
  });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: /^Role of/ }).click();
  await expect(page.getByRole('option')).toHaveText(['Certificate', 'Test report']);
  await page.getByRole('option', { name: 'Certificate' }).click();
  await dialog.getByRole('button', { name: 'Add 1 asset' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'e2e-accessory.pdf' })).toBeVisible();
  // Links on a record are kept with its other changes until they are saved
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(save).toBeDisabled();

  // The link outlives the role, and is listed until it is dealt with
  await page.goto(`/default/entity-types/${type.id}`);
  await openAssets();
  await roles.getByRole('checkbox', { name: 'Certificate: Documents' }).click();
  await page.getByRole('button', { name: 'Save entity type' }).click();
  const review = page.getByRole('region', { name: 'Linked assets to review' });
  await expect(review.getByRole('row', { name: /e2e-accessory\.pdf/ })).toContainText(
    'Certificate'
  );
  await review.getByRole('link').click();
  await expect(page.getByRole('alert')).toContainText('no longer take this in the role');
});

import { expect, test } from '@playwright/test';

const api = '/api/workspaces/battery-e2e';

test('creates a battery passport from the template and publishes a battery', async ({ page }) => {
  // In a workspace of its own, as other tests count the channels and families of the default one
  const setup = async (path: string, data: object) => {
    const response = await page.request.post(path, { data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await setup('/api/workspaces', { id: 'battery-e2e', name: 'Battery e2e' });
  const type = await setup(`${api}/entity-types`, { code: 'pack', label: 'Battery pack' });

  await page.goto('/battery-e2e/channels');
  await page.getByRole('button', { name: 'New battery passport' }).click();
  const dialog = page.getByRole('dialog', { name: 'New battery passport' });
  await dialog.getByRole('combobox', { name: 'Entity type' }).selectOption('pack');
  await dialog.getByRole('checkbox', { name: 'Electric vehicle' }).check();
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(
    dialog.getByRole('region', { name: 'Preview' }).getByText('battery_rated_capacity')
  ).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Preview' })).toBeInViewport();
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole('row').filter({ hasText: 'battery_passport' });
  await expect(row).toBeVisible();

  const families = (await (
    await page.request.get(`${api}/entity-types/${type.id}/families`)
  ).json()) as { id: string; code: string }[];
  const record = await setup(`${api}/entities`, {
    entity_type_id: type.id,
    family_id: families.find(family => family.code === 'battery_ev')!.id
  });
  const attributes = (await (await page.request.get(`${api}/attributes`)).json()) as {
    id: string;
    code: string;
  }[];
  const weight = attributes.find(attribute => attribute.code === 'battery_weight')!;
  const saved = await page.request.put(`${api}/entities/${record.id}/values/${weight.id}/*/*/*`, {
    data: { value: { amount: 410, unit: 'kg' } }
  });
  expect(saved.ok(), await saved.text()).toBe(true);

  const passport = `/api/public/passport/battery-e2e/battery_passport/${record.id}/page`;
  expect((await page.request.get(passport)).status()).toBe(404);
  await row.getByRole('button', { name: 'Passport' }).click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('checkbox', { name: 'Public passport pages' }).check();
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings).toBeHidden();

  await page.goto(passport);
  await expect(page.getByText('Battery weight')).toBeVisible();
  await expect(page.getByText('410 kg')).toBeVisible();
});

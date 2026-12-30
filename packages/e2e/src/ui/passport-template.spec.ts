import { expect, test } from '@playwright/test';

const api = '/api/workspaces/battery-e2e';

test('creates a battery passport from the template and publishes a model', async ({ page }) => {
  // In a workspace of its own, as other tests count the channels and families of the default one
  const setup = async (path: string, data: object) => {
    const response = await page.request.post(path, { data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await setup('/api/workspaces', { id: 'battery-e2e', name: 'Battery e2e' });
  // The record page needs a locale
  await setup(`${api}/locales`, { code: 'en', label: 'English' });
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
  const channel = page.getByRole('region', { name: 'Global' }).getByRole('article');
  await expect(channel).toHaveCount(1);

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
  const safety = attributes.find(attribute => attribute.code === 'battery_safety_measures')!;
  for (const [id, value] of [
    [weight.id, { amount: 410, unit: 'kg' }],
    [safety.id, 'Wear insulating gloves']
  ] as const) {
    const saved = await page.request.put(`${api}/entities/${record.id}/values/${id}/*/*/*`, {
      data: { value }
    });
    expect(saved.ok(), await saved.text()).toBe(true);
  }

  const passport = `/api/public/passport/battery-e2e/battery_passport/${record.id}/page`;
  expect((await page.request.get(passport)).status()).toBe(404);
  await channel.getByRole('link').click();
  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: 'Passport' }).click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('checkbox', { name: 'Public passport pages' }).check();
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings).toBeHidden();

  await page.goto(passport);
  await expect(page.getByText('Battery weight')).toBeVisible();
  await expect(page.getByText('410 kg')).toBeVisible();
  await expect(page.getByText('Safety measures')).toBeHidden();

  // A reader with an access code sees what they are entitled to, until it is revoked
  await page.goto('/battery-e2e/channels/battery_passport');
  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: 'Passport' }).click();
  await settings.getByRole('button', { name: 'Access codes' }).click();
  await settings.getByRole('button', { name: 'New access code' }).click();
  await settings.getByRole('textbox', { name: 'Given to' }).fill('Scrapyard Ltd');
  await settings
    .getByRole('combobox', { name: 'Kind of reader' })
    .selectOption('Treatment facility for vehicles or electronic waste');
  await settings.getByLabel('Expires').fill('2099-01-01');
  await settings.getByRole('button', { name: 'Create access code' }).click();
  const code = await settings
    .getByRole('textbox', { name: 'Access code for Scrapyard Ltd' })
    .inputValue();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(settings.getByRole('row').filter({ hasText: 'Scrapyard Ltd' })).toBeVisible();

  const open = async () => {
    await page.goto(passport);
    await page.getByLabel('access code').fill(code);
    await page.getByRole('button', { name: 'Open' }).click();
  };
  await open();
  await expect(page.getByText('Wear insulating gloves')).toBeVisible();
  await expect(page.getByText('410 kg')).toBeVisible();

  await page.goto('/battery-e2e/channels/battery_passport');
  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: 'Passport' }).click();
  await settings.getByRole('button', { name: 'Access codes' }).click();
  await settings.getByRole('button', { name: 'Revoke' }).click();
  await expect(settings.getByText('Revoked')).toBeVisible();
  await open();
  await expect(page.getByRole('alert')).toContainText('not valid');
  await expect(page.getByText('Wear insulating gloves')).toBeHidden();
});

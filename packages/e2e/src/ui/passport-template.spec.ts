import { startFakeEuRegistry } from '../../../server/src/domain/passports/registry/testing/fakeEuRegistry';
import { expect, test } from '@playwright/test';
import { euRegistryPort } from '../support/env';

const api = '/api/workspaces/battery-e2e';

test('creates a battery passport from the template and publishes a model and its batteries', async ({
  page
}) => {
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
  await row.getByRole('button', { name: 'Passport' }).click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('checkbox', { name: 'Public passport pages' }).check();
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings).toBeHidden();

  await page.goto(passport);
  await expect(page.getByText('Battery weight')).toBeVisible();
  await expect(page.getByText('410 kg')).toBeVisible();
  await expect(page.getByText('Safety measures')).toBeHidden();

  // A reader with an access code sees what they are entitled to, until it is revoked
  await page.goto('/battery-e2e/channels');
  await row.getByRole('button', { name: 'Passport' }).click();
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

  await page.goto('/battery-e2e/channels');
  await row.getByRole('button', { name: 'Passport' }).click();
  await settings.getByRole('button', { name: 'Access codes' }).click();
  await settings.getByRole('button', { name: 'Revoke' }).click();
  await expect(settings.getByText('Revoked')).toBeVisible();
  await open();
  await expect(page.getByRole('alert')).toContainText('not valid');
  await expect(page.getByText('Wear insulating gloves')).toBeHidden();

  // Two batteries of the model, one with a date of its own
  const date = attributes.find(attribute => attribute.code === 'battery_date_of_manufacture')!;
  await setup(`${api}/entities/${record.id}/lots`, {
    kind: 'serial',
    code: 'SN-1',
    values: [{ attribute_id: date.id, value: '2027-03-01' }]
  });
  await setup(`${api}/entities/${record.id}/lots`, { kind: 'serial', code: 'SN-2' });
  await page.goto(`/battery-e2e/catalog/${type.id}/${record.id}`);
  await page.getByRole('link', { name: 'Individual items' }).click();
  const battery = page.getByRole('row').filter({ hasText: 'SN-1' });
  await expect(page.getByRole('row').filter({ hasText: 'SN-2' })).toBeVisible();
  const download = page.waitForEvent('download');
  await battery.getByRole('link', { name: 'Download QR code of SN-1' }).click();
  expect((await download).suggestedFilename()).toBe('SN-1.svg');
  const opened = page.waitForEvent('popup');
  await battery.getByRole('link', { name: 'Open the passport of SN-1' }).click();
  const own = await opened;
  await expect(own.getByText('SN-1', { exact: true })).toBeVisible();
  await expect(own.getByText('2027-03-01')).toBeVisible();
  await expect(own.getByText('410 kg')).toBeVisible();

  // The channel is connected to the EU registry with a key that is added there
  const registry = await startFakeEuRegistry(euRegistryPort);
  try {
    await page.goto('/battery-e2e/channels');
    await row.getByRole('button', { name: 'Passport' }).click();
    await settings.getByRole('checkbox', { name: 'A passport for every serial item' }).check();
    await settings.getByRole('button', { name: 'EU registry' }).click();
    await settings.getByRole('textbox', { name: 'Registering company' }).fill('Brand AB');
    await settings.getByRole('textbox', { name: 'Client ID' }).fill('service-account-1');
    await settings.getByRole('button', { name: 'Save' }).click();
    const publicKey = settings.getByRole('textbox', { name: 'Public key' });
    await expect(publicKey).toHaveValue(/BEGIN PUBLIC KEY/);
    const testConnection = settings.getByRole('button', { name: 'Test the connection' });
    await testConnection.click();
    await expect(settings.getByRole('alert')).toContainText('invalid_client');
    const keyId = (await settings.getByText('Key ID:').innerText()).replace('Key ID: ', '');
    registry.keys.set(keyId, await publicKey.inputValue());
    await testConnection.click();
    await expect(settings.getByText('Connected.')).toBeVisible();

    // This server has no public address, without which nothing can be registered
    await settings.getByRole('button', { name: 'Register all batteries' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('no legal effect');
    await confirm.getByRole('button', { name: 'Register' }).click();
    await expect(settings.getByRole('alert')).toContainText('PUBLIC_APP_URL');
  } finally {
    await registry.close();
  }

  // How each battery stands, as a server with a public address answers
  const sent: unknown[] = [];
  await page.route('**/passport/records/*/items?*', async route => {
    const answer = (await (await route.fetch()).json()) as {
      items: { serial: string; link: string; registration: unknown }[];
    };
    const registered = { status: 'registered', registration_id: 'URI-AAAA', problems: [] };
    const problems = [{ kind: 'missing', field: 'Battery chemistry', message: '' }];
    const notReady = { status: 'not_ready', registration_id: null, problems };
    await route.fulfill({
      json: {
        ...answer,
        registry: { environment: 'production', ready: true },
        items: answer.items.map(item => ({
          ...item,
          registration: {
            identifier: item.link,
            ...(item.serial === 'SN-1' ? registered : notReady)
          }
        }))
      }
    });
  });
  await page.route('**/passport/registry/registrations', async route => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, json: { queued: 1 } });
  });
  await page.goto(`/battery-e2e/catalog/${type.id}/${record.id}`);
  await page.getByRole('link', { name: 'Individual items' }).click();
  await expect(battery).toContainText('URI-AAAA');
  await expect(page.getByRole('checkbox', { name: 'Select SN-1' })).toBeDisabled();
  await expect(page.getByRole('row').filter({ hasText: 'SN-2' })).toContainText(
    'Battery chemistry is missing'
  );
  await page.getByRole('checkbox', { name: 'Select SN-2' }).check();
  await page.getByRole('button', { name: 'Register 1 selected' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('cannot be undone');
  await confirm.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByText('The registration has started')).toBeVisible();
  expect(sent).toMatchObject([{ record: record.id, items: [expect.any(String)] }]);
});

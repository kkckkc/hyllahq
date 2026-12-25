import { expect, test } from '@playwright/test';

/** A small red PNG. */
const PHOTO =
  'iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAARUlEQVRYhe3YsQkAMAwDwd9/Ng2VHdykOXBvELYeqdWXyeJIPceVd4qBjGUGEsFisBgsDhaDxWBxsCgtJpinipjypbMGD4yM+z0gokmtAAAAAElFTkSuQmCC';

test('a default alt text shows on every record linking the image, unless one has its own', async ({
  page
}) => {
  const base = '/api/workspaces/default';
  const name = `default-alt-${Date.now()}.png`;
  const uploaded = await page.request.post(`${base}/assets`, {
    headers: {
      'content-type': 'image/png',
      'content-disposition': `attachment; filename="${name}"`
    },
    data: Buffer.from(PHOTO, 'base64')
  });
  expect(uploaded.ok()).toBe(true);
  const { id } = (await uploaded.json()) as { id: string };

  // Two records of the seeded catalog that link the image
  const paths: string[] = [];
  await page.goto('/default');
  for (const title of ['Trail Backpack 30L', 'Merino Crew Sweater']) {
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('link', { name: title }).first().click();
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
    const path = new URL(page.url()).pathname;
    const linked = await page.request.post(`${base}/entities/${path.split('/').at(-1)}/assets`, {
      data: { asset_id: id, role: 'gallery' }
    });
    expect(linked.ok()).toBe(true);
    paths.push(path);
  }

  await page.goto(`/default/assets?q=${name}`);
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  const field = page.getByLabel('Default alt text in en', { exact: true });
  await field.fill('A red square');
  const saved = page.waitForResponse(response => response.url().endsWith(`/assets/${id}/alt/en`));
  await field.blur();
  expect((await saved).ok()).toBe(true);

  const tile = page.getByRole('button', { name, exact: true });
  const alt = page.getByLabel(`Alt text in en for ${name}`, { exact: true });
  for (const path of paths) {
    await page.goto(`${path}?tab=assets`);
    await tile.click();
    await expect(alt).toHaveAttribute('placeholder', 'A red square');
    await expect(alt).toHaveValue('');
  }

  // The last record describes the image its own way, which wins over the default
  await alt.fill('A crimson square');
  await alt.blur();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(alt).toHaveValue('A crimson square');
  await page.goto(`${paths[0]}?tab=assets`);
  await tile.click();
  await expect(alt).toHaveAttribute('placeholder', 'A red square');

  // An accepted suggestion is an edit of the record, saved with it like a typed text
  await page.goto('/default/settings/ai');
  await page.getByLabel('Model', { exact: true }).fill('stub-model');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('AI settings saved')).toBeVisible();
  await page.goto(`${paths[0]}?tab=assets`);
  await tile.click();
  await page.getByRole('button', { name: `Suggest alt text in en for ${name}` }).click();
  await page
    .getByRole('button', { name: `Accept the suggested alt text in en for ${name}` })
    .click();
  await expect(alt).toHaveValue('Stub alt text');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(alt).toHaveValue('Stub alt text');

  // In the library a suggestion is for the image itself, and saved as soon as it is accepted
  await page.goto(`/default/assets?q=${name}`);
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  const suggest = page.getByRole('button', { name: `Suggest alt text in en for ${name}` });
  const proposal = page.getByTestId('alt-proposal');
  await suggest.click();
  await expect(proposal).toContainText('Stub alt text');
  await page
    .getByRole('button', { name: `Reject the suggested alt text in en for ${name}` })
    .click();
  await expect(proposal).toBeHidden();
  await expect(field).toHaveValue('A red square');
  await suggest.click();
  await page
    .getByRole('button', { name: `Accept the suggested alt text in en for ${name}` })
    .click();
  await expect(field).toHaveValue('Stub alt text');
  await page.reload();
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(field).toHaveValue('Stub alt text');
});

import { expect, test } from '@playwright/test';

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

test('shows what a channel reports on the record and filters the list by it', async ({ page }) => {
  const base = '/api/workspaces/default';
  await page.goto('/default');
  const found = await page.request.get(`${base}/search`, { params: { q: 'Trail Backpack' } });
  await expect(found).toBeOK();
  const { items } = (await found.json()) as {
    items: { id: string; entity_type_id: string; title: string; variant: boolean }[];
  };
  const product = items.find(item => item.title === 'Trail Backpack 30L' && !item.variant)!;
  expect(product).toBeDefined();

  const reported = await page.request.post(`${base}/channels/web/signals`, {
    data: {
      signals: [
        { entity_id: product.id, kind: 'rating', date: daysAgo(6), value: 4.6 },
        { entity_id: product.id, kind: 'rating', date: daysAgo(2), value: 2.1 },
        { entity_id: product.id, kind: 'listing_status', date: daysAgo(1), value: 'suppressed' }
      ]
    }
  });
  await expect(reported).toBeOK();

  await page.goto(`/default/catalog/${product.entity_type_id}/${product.id}`);
  await page.getByRole('link', { name: 'Signals', exact: true }).click();
  const rating = page.getByRole('row', { name: /Rating/ });
  await expect(rating.getByText('2.1')).toBeVisible();
  await expect(rating.getByText('−2.5')).toBeVisible();
  await expect(rating.getByRole('img', { name: /Rating, 2 reports/ })).toBeVisible();
  await expect(
    page.getByRole('row', { name: /Listing status/ }).getByText('Suppressed')
  ).toBeVisible();

  const list = `/default/catalog/${product.entity_type_id}`;
  await page.goto(`${list}?signalChannel=web&signalKind=rating&signalMax=2.5`);
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
  await expect(page.getByText('Worst Rating')).toBeVisible();

  await page.goto(`${list}?signalChannel=web&signalKind=rating&signalMin=4`);
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);

  // The filter is shown as a chip that takes it away
  await page.goto(`${list}?signalChannel=web&signalKind=rating&signalMax=2.5`);
  await page.getByRole('button', { name: /Web shop · Rating/ }).click();
  await expect(page).not.toHaveURL(/signalChannel/);
});

test('sets alerts on a drop from the previous value', async ({ page }) => {
  await page.goto('/default/channels');
  await page
    .getByRole('row', { name: /Web shop/ })
    .getByRole('button', { name: 'Alerts', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Alerts for Web shop' });
  const choice = (option: string) =>
    dialog.locator('select').filter({ has: page.locator(`option[value="${option}"]`) });

  await choice('search_rank').selectOption('search_rank');
  await choice('percent').selectOption('places');
  await dialog.getByRole('spinbutton', { name: 'Alert when it falls by (places)' }).fill('5');
  await dialog.getByRole('checkbox').first().click();
  await dialog.getByRole('button', { name: 'Add alert' }).click();
  await expect(dialog.getByRole('row', { name: /Search rank.*Falls 5 places/ })).toBeVisible();

  // Places are for search rank only
  await choice('search_rank').selectOption('content_score');
  await expect(choice('percent')).toHaveValue('value');
  await choice('percent').selectOption('percent');
  await dialog.getByRole('spinbutton', { name: 'Alert when it drops by (%)' }).fill('20');
  await dialog.getByRole('checkbox').first().click();
  await dialog.getByRole('button', { name: 'Add alert' }).click();
  await expect(dialog.getByRole('row', { name: /Content score.*Drops by 20%/ })).toBeVisible();
});

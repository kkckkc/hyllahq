import { expect, test } from '@playwright/test';
import { pickOption } from '../support/dropdown';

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
  await expect(
    rating.getByRole('button', { name: /Show chart for Web shop.*Rating, 2 reports/ })
  ).toBeVisible();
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

test('charts a signal over a period of choice', async ({ page }) => {
  const base = '/api/workspaces/default';
  await page.goto('/default');
  const found = await page.request.get(`${base}/search`, { params: { q: 'Trail Backpack' } });
  const { items } = (await found.json()) as {
    items: { id: string; entity_type_id: string; title: string; variant: boolean }[];
  };
  const product = items.find(item => item.title === 'Trail Backpack 30L' && !item.variant)!;
  const reported = await page.request.post(`${base}/channels/web/signals`, {
    data: {
      signals: [
        { entity_id: product.id, kind: 'content_score', date: daysAgo(60), value: 35 },
        { entity_id: product.id, kind: 'content_score', date: daysAgo(20), value: 50 },
        { entity_id: product.id, kind: 'content_score', date: daysAgo(10), value: 62 },
        { entity_id: product.id, kind: 'content_score', date: daysAgo(1), value: 81 },
        { entity_id: product.id, kind: 'listing_status', date: daysAgo(9), value: 'live' },
        { entity_id: product.id, kind: 'listing_status', date: daysAgo(1), value: 'suppressed' }
      ]
    }
  });
  await expect(reported).toBeOK();

  await page.goto(`/default/catalog/${product.entity_type_id}/${product.id}?tab=signals`);
  const open = page.getByRole('row', { name: /Content score/ }).getByRole('button');
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Content score' });
  const chart = dialog.getByRole('slider', { name: /Content score, 3 reports/ });
  const readout = dialog.getByTestId('signal-readout');
  await expect(readout).toContainText('81');

  // The pointer reads the report closest to it, and leaving shows the latest again
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + 20);
  await expect(readout).toContainText('50');
  await page.mouse.move(box.x + box.width / 2, box.y - 60);
  await expect(readout).toContainText('81');

  await chart.focus();
  await chart.press('ArrowLeft');
  await expect(chart).toHaveAttribute('aria-valuetext', /: 62$/);
  await expect(readout).toContainText('62');
  await chart.press('Home');
  await expect(chart).toHaveAttribute('aria-valuetext', /: 50$/);
  await chart.press('End');
  await expect(chart).toHaveAttribute('aria-valuetext', /: 81$/);

  await dialog.getByRole('button', { name: '90 days' }).click();
  const wider = dialog.getByRole('slider', { name: /Content score, 4 reports/ });
  await wider.press('Home');
  await expect(readout).toContainText('35');

  await dialog.getByLabel('To date').fill(daysAgo(15));
  await expect(dialog.getByRole('slider', { name: /Content score, 2 reports/ })).toBeVisible();
  await dialog.getByLabel('From date').fill(daysAgo(14));
  await expect(dialog.getByRole('alert')).toContainText('not after the end date');
  await dialog.getByLabel('To date').fill(daysAgo(12));
  await expect(dialog.getByText('No reports in this period.')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  // The keyboard opens it as well
  const status = page.getByRole('row', { name: /Listing status/ }).getByRole('button');
  await status.press('Enter');
  const statusChart = page.getByRole('dialog', { name: 'Listing status' }).getByRole('slider');
  await expect(statusChart).toHaveAttribute('aria-valuetext', /: Suppressed$/);
  await statusChart.press('Home');
  await expect(statusChart).toHaveAttribute('aria-valuetext', /: Live$/);
});

test('sets alerts on a drop from the previous value', async ({ page }) => {
  await page.goto('/default/channels/web');
  await page.getByRole('button', { name: 'More for Web shop' }).click();
  await page.getByRole('menuitem', { name: 'Alerts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Alerts for Web shop' });
  const signal = dialog.getByRole('combobox', { name: 'Signal' });
  const comparison = dialog.getByRole('combobox', { name: 'Compare with' });

  await pickOption(signal, 'Search rank');
  await pickOption(comparison, 'The previous value, in places');
  await dialog.getByRole('spinbutton', { name: 'Alert when it falls by (places)' }).fill('5');
  await dialog.getByRole('checkbox').first().click();
  await dialog.getByRole('button', { name: 'Add alert' }).click();
  await expect(dialog.getByRole('row', { name: /Search rank.*Falls 5 places/ })).toBeVisible();

  // Places are for search rank only
  await pickOption(signal, 'Content score');
  await expect(comparison).toHaveText('A fixed value');
  await pickOption(comparison, 'The previous value, in percent');
  await dialog.getByRole('spinbutton', { name: 'Alert when it drops by (%)' }).fill('20');
  await dialog.getByRole('checkbox').first().click();
  await dialog.getByRole('button', { name: 'Add alert' }).click();
  await expect(dialog.getByRole('row', { name: /Content score.*Drops by 20%/ })).toBeVisible();
});

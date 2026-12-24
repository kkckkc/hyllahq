import { expect, type Page, test } from '@playwright/test';

const base = '/api/workspaces/default';

const client = (page: Page) => {
  const send = async <T>(method: 'get' | 'post' | 'put', path: string, data?: unknown) => {
    const response = await page.request[method](`${base}${path}`, data ? { data } : {});
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as T;
  };
  const setup = async () => {
    const types = await send<{ id: string; code: string }[]>('get', '/entity-types');
    const attributes = await send<{ id: string; code: string }[]>('get', '/attributes');
    return {
      product: types.find(type => type.code === 'product')!.id,
      brand: attributes.find(attribute => attribute.code === 'brand')!.id
    };
  };
  /** A new record with a brand proposed for it; the seeded admin may approve their own. */
  const propose = async (product: string, brand: string, title: string) => {
    const record = await send<{ id: string }>('post', '/entities', { entity_type_id: product });
    const request = await send<{ id: string }>('post', '/change-requests', {
      entity_id: record.id,
      title,
      items: [{ attribute_id: brand, locale: '*', channel: '*', value: title }],
      submit: true
    });
    return { record: record.id, request: request.id };
  };
  return { send, setup, propose };
};

test('several change requests are approved and rejected together', async ({ page }) => {
  const { send, setup, propose } = client(page);
  const { product, brand } = await setup();
  const name = `E2E Bulk ${Date.now()}`;
  const titles = [`${name} A`, `${name} B`, `${name} C`];
  const made = [];
  for (const title of titles) made.push(await propose(product, brand, title));
  const brandOf = (record: string) =>
    send<{ value: unknown }>('get', `/entities/${record}/values/${brand}/*/*/*`);
  // Someone sets the value of the last one by hand meanwhile
  await send('put', `/entities/${made[2]!.record}/values/${brand}/*/*/*`, { value: 'By hand' });

  await page.goto('/default/changes');
  const box = (title: string) =>
    page.getByRole('checkbox', { name: new RegExp(`^Select ${title}`) });
  await expect(page.getByRole('button', { name: 'Approve selected' })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Select all on this page' }).click();
  for (const title of titles) await expect(box(title)).toBeChecked();
  await page.getByRole('button', { name: 'Clear selection' }).click();
  for (const title of titles) await box(title).click();
  await expect(page.getByText('3 selected')).toBeVisible();

  await page.getByRole('button', { name: 'Approve selected' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approve 3 requests' }).click();
  const result = page.getByRole('region', { name: 'Result' });
  const approved = result.getByRole('list', { name: '2 requests approved' });
  await expect(approved.getByText(titles[0]!)).toBeVisible();
  await expect(approved.getByText(titles[1]!)).toBeVisible();
  const failed = result.getByRole('list', { name: '1 request failed' });
  await expect(failed.getByText(titles[2]!)).toBeVisible();
  await expect(failed.getByText('A value has changed since it was proposed')).toBeVisible();
  await expect(
    page.getByRole('status').getByText('2 requests approved. 1 request failed')
  ).toBeAttached();
  expect((await brandOf(made[0]!.record)).value).toBe(titles[0]);
  expect((await brandOf(made[1]!.record)).value).toBe(titles[1]);
  expect((await brandOf(made[2]!.record)).value).toBe('By hand');

  // What failed still waits, and nothing is selected any more
  await expect(box(titles[0]!)).toHaveCount(0);
  await expect(box(titles[2]!)).not.toBeChecked();
  await box(titles[2]!).click();
  await page.getByRole('button', { name: 'Reject selected' }).click();
  const reject = page.getByRole('button', { name: 'Reject 1 request' });
  await expect(reject).toBeDisabled();
  await page.getByLabel('Why are they rejected?').fill('Set by hand');
  await reject.click();
  await expect(result.getByRole('list', { name: '1 request rejected' })).toBeVisible();
  await expect(box(titles[2]!)).toHaveCount(0);
  await result.getByRole('button', { name: 'Dismiss' }).click();
  await expect(result).toHaveCount(0);
});

test('a selection is kept across pages', async ({ page }) => {
  const { send, setup, propose } = client(page);
  const { product, brand } = await setup();
  const name = `E2E Paged ${Date.now()}`;
  const made: string[] = [];
  try {
    // One more than a page holds, newest first
    for (let index = 0; index < 26; index += 1) {
      made.push((await propose(product, brand, `${name} ${index}.`)).request);
    }
    await page.goto('/default/changes');
    await page.getByRole('checkbox', { name: `Select ${name} 25.` }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('checkbox', { name: `Select ${name} 0.` }).click();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Approve selected' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Approve 2 requests' }).click();
    const approved = page.getByRole('list', { name: '2 requests approved' });
    await expect(approved.getByText(`${name} 25.`)).toBeVisible();
    await expect(approved.getByText(`${name} 0.`)).toBeVisible();
    await expect(page).toHaveURL(/\/changes$/);
  } finally {
    await send('post', '/change-requests/decisions', {
      ids: made,
      decision: 'reject',
      comment: 'Test finished'
    });
  }
});

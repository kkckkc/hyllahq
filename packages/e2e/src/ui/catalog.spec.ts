import { expect, type Page, test } from '@playwright/test';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createReadinessEvaluator } from '../../../server/src/domain/readiness/readinessEvaluator';
import { pickOption } from '../support/dropdown';
import { e2eEnv } from '../support/env';

/** What the job server does after a change, which does not run here. */
const evaluateReadiness = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const evaluator = createReadinessEvaluator({ db, pollIntervalMs: 5 });
  try {
    while ((await evaluator.tick()) > 0);
  } finally {
    await db.core.close();
  }
};

const filtersPopup = (page: Page) => page.getByRole('dialog', { name: 'Filters', exact: true });
const filtersSidebar = (page: Page) =>
  page.getByRole('complementary', { name: 'Filters', exact: true });
/** The button counts the filters that are set after its name. */
const filtersButton = (page: Page) => page.getByRole('button', { name: /^Filters ?\d*$/ });

const openFilters = async (page: Page) => {
  const popup = filtersPopup(page);
  // Opened again while it still closes, it would keep what was folded out
  await expect(popup).toHaveCount(0);
  await filtersButton(page).click();
  await expect(popup).toBeVisible();
  return popup;
};

const saveView = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Save view' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save view' });
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: /save|create/i }).click();
  await expect(dialog).toHaveCount(0);
};

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
});

test('lists the seeded products', async ({ page }) => {
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Merino Crew Sweater' })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Previous', exact: true })).toBeEnabled();
});

test('searches records', async ({ page }) => {
  await page.getByLabel('Search records').fill('Merino');
  await expect(page.getByRole('link', { name: 'Merino Crew Sweater' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);
});

test('filters on status', async ({ page }) => {
  await page
    .getByRole('tablist', { name: 'Status' })
    .getByRole('tab', { name: /archived/i })
    .click();
  await expect(page.getByRole('link', { name: 'Canvas Tote Bag 2023' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);
});

test('narrows the list by facets and keeps them in a saved view', async ({ page }) => {
  const filters = await openFilters(page);
  // Attributes are added to the panel from a list
  await filters.getByRole('button', { name: 'Customize filters' }).click();
  const customize = page.getByRole('region', { name: 'Customize filters' });
  await customize.getByRole('checkbox', { name: /^Colour/ }).click();
  await customize.getByRole('button', { name: 'Back to filters' }).click();
  // Counts records, so a colour of a variant counts its product once
  await filters.getByText('Colour', { exact: true }).click();
  await expect(filters.getByRole('checkbox', { name: 'Red' })).toBeVisible();
  await filters.getByRole('checkbox', { name: 'Red' }).click();
  await expect(page.getByRole('link', { name: 'Merino Crew Sweater' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);
  await expect(page.getByText('1-1 of 1', { exact: true })).toBeVisible();
  // The other colours stay choosable
  await expect(filters.getByRole('checkbox', { name: 'Blue' })).toBeVisible();

  await saveView(page, 'Red things');
  await openFilters(page);
  await filters.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
  await page.getByRole('button', { name: /^Red things/ }).click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Remove filter Colour: Red' }).click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
});

test('narrows the list to records that are not ready and keeps it in a view', async ({ page }) => {
  const base = '/api/workspaces/default';
  const backpack = page.getByRole('link', { name: 'Trail Backpack 30L' });
  const entityId = (await backpack.getAttribute('href'))!.split('?')[0]!.split('/').at(-1)!;
  const rejected = await page.request.post(`${base}/channels/web/rejections`, {
    data: { rejections: [{ entity_id: entityId, reason: 'The images are too small' }] }
  });
  expect(rejected.ok()).toBe(true);
  try {
    await evaluateReadiness();

    const filters = await openFilters(page);
    await filters.getByRole('button', { name: 'Readiness' }).first().click();
    await expect(filters.getByText('Pick a channel above to filter on readiness')).toBeVisible();
    await page.getByRole('combobox', { name: 'Channel' }).click();
    await page.getByRole('option', { name: 'Web shop', exact: true }).click();
    // Going to the header closed the popup
    await openFilters(page);
    await filters.getByRole('button', { name: 'Readiness' }).first().click();
    await filters.getByRole('button', { name: 'Ready', exact: true }).click();
    await expect(page).toHaveURL(/readiness=ready/);
    await expect(backpack).toHaveCount(0);
    await filters.getByRole('button', { name: 'Not ready', exact: true }).click();
    await expect(page).toHaveURL(/readiness=not_ready/);
    await expect(backpack).toBeVisible();

    await saveView(page, 'To fix');
    await page.getByRole('button', { name: /^Remove filter Not ready: Web shop/ }).click();
    await expect(page).not.toHaveURL(/readiness=/);
    await openFilters(page);
    await filters.getByRole('button', { name: /^To fix/ }).click();
    await expect(page).toHaveURL(/readiness=not_ready/);
    await expect(backpack).toBeVisible();
  } finally {
    // The other tests release and deliver the same record
    const open = (await (
      await page.request.get(`${base}/channels/web/rejections?entity_id=${entityId}`)
    ).json()) as { id: string }[];
    for (const { id } of open) {
      await page.request.delete(`${base}/entities/${entityId}/rejections/${id}`);
    }
  }
});

test('opens the filters in a popup that can be docked as a sidebar', async ({ page }) => {
  const popup = filtersPopup(page);
  const sidebar = filtersSidebar(page);
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
  await expect(sidebar).toHaveCount(0);
  await openFilters(page);
  await popup.getByRole('button', { name: 'Dock filters as a sidebar' }).click();
  await expect(sidebar).toBeVisible();
  await expect(popup).toHaveCount(0);
  await expect(filtersButton(page)).toHaveCount(0);
  // The keyboard goes on from the button that takes the place of the one pressed
  const hide = sidebar.getByRole('button', { name: 'Hide filters' });
  await expect(hide).toBeFocused();

  await page.reload();
  await expect(sidebar).toBeVisible();
  await expect(hide).not.toBeFocused();
  await hide.click();
  await expect(sidebar).toHaveCount(0);
  await expect(filtersButton(page)).toBeFocused();
  await openFilters(page);
});

test('applies what was typed in a filter when the popup closes', async ({ page }) => {
  await page.getByRole('combobox', { name: 'Channel' }).click();
  await page.getByRole('option', { name: 'Web shop', exact: true }).click();
  const popup = await openFilters(page);
  const atLeast = popup.getByRole('textbox', { name: /complete/i });
  await atLeast.fill('10');
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(page).toHaveURL(/completenessMin=10/);

  await openFilters(page);
  await atLeast.fill('20');
  await page.getByRole('heading', { name: 'Product', exact: true }).click();
  await expect(popup).toHaveCount(0);
  await expect(page).toHaveURL(/completenessMin=20/);
});

test('opens and renames a saved view from the popup', async ({ page }) => {
  await page
    .getByRole('tablist', { name: 'Status' })
    .getByRole('tab', { name: /archived/i })
    .click();
  await expect(page).toHaveURL(/status=archived/);
  await saveView(page, 'Popup view');
  const popup = await openFilters(page);
  await popup.getByRole('button', { name: 'Clear filters' }).click();
  await popup.getByRole('button', { name: /^Popup view/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename or share' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename or share' });
  await dialog.getByRole('textbox').fill('Renamed view');
  await dialog.getByRole('button', { name: /save/i }).click();
  await expect(dialog).toHaveCount(0);
  // The popup is still there under the dialog, and closes when a view is opened
  await popup.getByRole('button', { name: /^Renamed view/ }).click();
  await expect(popup).toHaveCount(0);
  await expect(page).toHaveURL(/view=/);
});

test('only shows facets for attributes in use by the entity type families', async ({ page }) => {
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Brand', exact: true })
    .click();
  const filters = await openFilters(page);
  await filters.getByRole('button', { name: 'Customize filters' }).click();
  const customize = page.getByRole('region', { name: 'Customize filters' });
  await expect(
    customize
      .getByRole('checkbox', { name: 'Family' })
      .or(customize.getByRole('checkbox', { name: 'Catalog' }))
      .first()
  ).toBeVisible();
  // Brands cannot be categorised
  await expect(customize.getByRole('checkbox', { name: 'Category' })).toHaveCount(0);
  await expect(customize.getByRole('checkbox', { name: /^Colour/ })).toHaveCount(0);
  await expect(customize.getByRole('checkbox', { name: /^Size/ })).toHaveCount(0);
});

test('remembers which filters are shown and resets them', async ({ page }) => {
  const filters = await openFilters(page);
  const customize = page.getByRole('region', { name: 'Customize filters' });
  const category = filters
    .getByRole('region')
    .filter({ has: page.getByRole('button', { name: 'Category tree' }) });
  // The facet is named after the category tree it lists, which has a menu to change it
  await expect(category).toBeVisible();
  await filters.getByRole('button', { name: 'Customize filters' }).click();
  await customize.getByRole('checkbox', { name: 'Category' }).click();
  await expect(customize.getByRole('checkbox', { name: 'Category' })).not.toBeChecked();
  await page.reload();
  await openFilters(page);
  await expect(category).toHaveCount(0);

  await filters.getByRole('button', { name: 'Customize filters' }).click();
  await customize.getByRole('button', { name: 'Reset to default' }).click();
  await expect(customize.getByRole('checkbox', { name: 'Category' })).toBeChecked();
  await customize.getByRole('button', { name: 'Back to filters' }).click();
  await expect(category).toBeVisible();
});

test('shows a hidden filter while it narrows the list, and clears it when hidden', async ({
  page
}) => {
  const filters = await openFilters(page);
  const family = filters.getByRole('region', { name: 'Family', exact: true });
  await family.locator('button[aria-pressed]').first().click();
  await expect(page).toHaveURL(/families=/);
  const narrowed = page.url();
  await filters.getByRole('button', { name: 'Customize filters' }).click();
  const customize = page.getByRole('region', { name: 'Customize filters' });
  await customize.getByRole('checkbox', { name: 'Family' }).click();
  await customize.getByRole('button', { name: 'Back to filters' }).click();
  await expect(family).toHaveCount(0);
  await expect(page).not.toHaveURL(/families=/);
  await page.goto(narrowed);
  await openFilters(page);
  await expect(family).toBeVisible();
});

test('docks the filters of one record type only', async ({ page }) => {
  const navigation = page.getByRole('navigation', { name: 'Main' });
  const sidebar = filtersSidebar(page);
  const popup = await openFilters(page);
  await popup.getByRole('button', { name: 'Dock filters as a sidebar' }).click();
  await expect(sidebar).toBeVisible();
  await navigation.getByRole('link', { name: 'Brand', exact: true }).click();
  await expect(filtersButton(page)).toBeVisible();
  await expect(sidebar).toHaveCount(0);
  await navigation.getByRole('link', { name: 'Product', exact: true }).click();
  await expect(sidebar).toBeVisible();
});

test('docks the filters of the asset library', async ({ page }) => {
  const sidebar = filtersSidebar(page);
  await page.goto('/default/assets');
  const popup = await openFilters(page);
  await popup.getByRole('button', { name: 'Dock filters as a sidebar' }).click();
  await expect(sidebar.getByRole('combobox', { name: 'Usage rights' })).toBeVisible();
  await page.reload();
  await expect(sidebar).toBeVisible();
  await sidebar.getByRole('button', { name: 'Hide filters' }).click();
  await expect(filtersButton(page)).toBeFocused();
  await expect(sidebar).toHaveCount(0);
});

test('edits the filters as conditions, and goes back to the panel when it can show them', async ({
  page
}) => {
  const backpack = page.getByRole('link', { name: 'Trail Backpack 30L' });
  const sweater = page.getByRole('link', { name: 'Merino Crew Sweater' });
  await page
    .getByRole('tablist', { name: 'Status' })
    .getByRole('tab', { name: /^active/i })
    .click();
  await expect(page).toHaveURL(/status=active/);
  const popup = await openFilters(page);
  await expect(page.getByText(/^Filters1$/)).toBeVisible();

  // The keyboard goes on from the button that takes the place of the one pressed
  await popup.getByRole('button', { name: 'Edit as conditions' }).click();
  const conditions = popup.getByRole('region', { name: 'Conditions' });
  const toPanel = conditions.getByRole('button', { name: 'Use the filter panel' });
  await expect(toPanel).toBeFocused();
  await expect(page).toHaveURL(/filter=/);
  await expect(page.getByText(/^Filters1$/)).toBeVisible();
  const status = conditions.getByRole('group', { name: 'Condition 1: Status' });
  await expect(status.getByRole('checkbox', { name: 'Active' })).toBeChecked();

  // An unfinished condition does not count, and stays while the popup is closed
  await conditions.getByRole('button', { name: 'Add condition' }).click();
  await pickOption(
    conditions.getByRole('group', { name: 'Condition 2' }).getByRole('combobox', { name: 'Field' }),
    'Colour'
  );
  const colour = conditions.getByRole('group', { name: 'Condition 2: Colour' });
  await expect(colour.getByText('Does not count yet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await openFilters(page);
  await pickOption(colour.getByRole('combobox', { name: 'Test' }), 'Is none of');
  await colour.getByRole('checkbox', { name: 'Red' }).click();
  await expect(sweater).toHaveCount(0);
  await expect(backpack).toBeVisible();
  await expect(page.getByText(/^Filters2$/)).toBeVisible();
  await expect(toPanel).toBeDisabled();
  await expect(
    conditions.getByText('The filter panel cannot show all of these conditions.')
  ).toBeVisible();

  // The controls above the list change the condition they are about
  await page.keyboard.press('Escape');
  await page.getByRole('tablist', { name: 'Status' }).getByRole('tab', { name: /^all/i }).click();
  await expect(page.getByText(/^Filters1$/)).toBeVisible();
  await page.getByLabel('Search records').fill('Backpack');
  await expect(page.getByText(/^Filters2$/)).toBeVisible();
  await expect(backpack).toBeVisible();

  await page.getByRole('button', { name: 'Remove filter Colour is not Red' }).click();
  await openFilters(page);
  await toPanel.click();
  await expect(popup.getByRole('button', { name: 'Edit as conditions' })).toBeFocused();
  await expect(page).toHaveURL(/q=Backpack/);
  await expect(page).not.toHaveURL(/filter=/);
  await expect(backpack).toBeVisible();
});

test('opens and changes a view that matches any of its conditions', async ({ page }) => {
  const base = '/api/workspaces/default';
  await expect(page).toHaveURL(/\/catalog\/[^/]+$/);
  const entityTypeId = new URL(page.url()).pathname.split('/').at(-1)!;
  const name = `Any of these ${Date.now()}`;
  const created = await page.request.post(`${base}/saved-views`, {
    data: {
      name,
      entity_type_id: entityTypeId,
      visibility: 'private',
      columns: null,
      record_filter: {
        match: 'any',
        conditions: [
          { field: 'text', text: 'Merino Crew' },
          { field: 'status', op: 'any_of', values: ['archived'] }
        ]
      }
    }
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { id } = (await created.json()) as { id: string };
  try {
    await page.reload();
    const popup = await openFilters(page);
    await popup.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await expect(popup).toHaveCount(0);
    const shown = async () => {
      await expect(page.getByRole('link', { name: 'Merino Crew Sweater' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Canvas Tote Bag 2023' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);
    };
    await shown();
    await page.reload();
    await shown();
    await expect(page.getByText('Any of:')).toBeVisible();
    // None of these can say that any of the conditions will do
    await expect(page.getByLabel('Search records')).toHaveCount(0);
    await expect(page.getByRole('tablist', { name: 'Status' })).toHaveCount(0);

    await openFilters(page);
    const conditions = popup.getByRole('region', { name: 'Conditions' });
    await conditions.getByRole('button', { name: 'Add condition' }).click();
    await pickOption(
      conditions
        .getByRole('group', { name: 'Condition 3' })
        .getByRole('combobox', { name: 'Field' }),
      'Colour'
    );
    const colour = conditions.getByRole('group', { name: 'Condition 3: Colour' });
    const red = colour.getByRole('checkbox', { name: 'Red' });
    // Named without how many records have it
    await expect(red).toBeVisible();
    await expect(colour.getByText(/^\d+$/)).toHaveCount(0);
    await red.click();
    await expect(page.getByText(/^Filters3$/)).toBeVisible();
    await page.keyboard.press('Escape');
    const saved = page.waitForResponse(
      response => response.url().includes(id) && response.request().method() !== 'GET'
    );
    await page.getByRole('button', { name: 'Save changes' }).click();
    const view = (await (await saved).json()) as { record_filter: { conditions: unknown[] } };
    expect(view.record_filter).toMatchObject({ match: 'any' });
    expect(view.record_filter.conditions).toHaveLength(3);
  } finally {
    await page.request.delete(`${base}/saved-views/${id}`);
  }
});

test('runs a bulk action on everything that any of the conditions matches', async ({ page }) => {
  const base = '/api/workspaces/default';
  await expect(page).toHaveURL(/\/catalog\/[^/]+$/);
  const entityTypeId = new URL(page.url()).pathname.split('/').at(-1)!;
  const attributes = (await (await page.request.get(`${base}/attributes`)).json()) as {
    code: string;
    id: string;
  }[];
  const nameId = attributes.find(attribute => attribute.code === 'name')!.id;
  const unique = Date.now();
  const ids: string[] = [];
  try {
    // More than one page of the list
    for (let index = 0; index < 26; index += 1) {
      const created = await page.request.post(`${base}/entities`, {
        data: {
          entity_type_id: entityTypeId,
          values: [
            { attribute_id: nameId, locale: 'en', channel: '*', value: `Many ${unique} ${index}` }
          ]
        }
      });
      expect(created.ok(), await created.text()).toBe(true);
      ids.push(((await created.json()) as { id: string }).id);
    }
    const filter = JSON.stringify({
      match: 'any',
      conditions: [
        { field: 'text', text: `Many ${unique}` },
        { field: 'text', text: 'Merino Crew' }
      ]
    });
    await page.goto(`/default/catalog/${entityTypeId}?${new URLSearchParams({ filter })}`);
    await expect(page.getByText('1-25 of 27', { exact: true })).toBeVisible();
    await page.getByRole('checkbox', { name: 'Select all on this page' }).click();
    await page.getByRole('button', { name: 'Select all 27 matching' }).click();
    await page.getByRole('button', { name: 'Bulk action' }).click();
    const dialog = page.getByRole('dialog', { name: 'Bulk action' });
    await dialog.getByRole('button', { name: 'Find & replace' }).click();
    await dialog.getByRole('textbox', { name: 'Find', exact: true }).fill('Many');
    const response = page.waitForResponse('**/bulk-actions/preview');
    await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
    expect(await (await response).json()).toMatchObject({ selected: 27 });
  } finally {
    for (const id of ids) await page.request.delete(`${base}/entities/${id}`);
  }
});

test('previews bulk find and replace with the channel chosen in the header', async ({ page }) => {
  const base = '/api/workspaces/default';
  await expect(page).toHaveURL(/\/catalog\/[^/]+$/);
  const entityTypeId = new URL(page.url()).pathname.split('/').at(-1);
  const attributes = (await (await page.request.get(`${base}/attributes`)).json()) as {
    code: string;
    id: string;
  }[];
  const name = attributes.find(attribute => attribute.code === 'name')!;
  const description = attributes.find(attribute => attribute.code === 'short_description')!;
  const title = 'Channel scope fixture';
  const created = await page.request.post(`${base}/entities`, {
    data: {
      entity_type_id: entityTypeId,
      catalog_codes: ['retail'],
      values: [
        { attribute_id: name.id, locale: 'en', channel: '*', value: title },
        ...['*', 'web', 'print'].map(channel => ({
          attribute_id: description.id,
          locale: 'en',
          channel,
          value: 'Old description'
        }))
      ]
    }
  });
  expect(created.ok()).toBe(true);
  const { id } = (await created.json()) as { id: string };

  try {
    await page.getByLabel('Search records').fill(title);
    await page.getByRole('checkbox', { name: `Select ${title}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Bulk action' });
    const previewChannels = async () => {
      await page.getByRole('button', { name: 'Bulk action' }).click();
      await dialog.getByRole('button', { name: 'Find & replace' }).click();
      await dialog.getByRole('textbox', { name: 'Find', exact: true }).fill('Old');
      const response = page.waitForResponse('**/bulk-actions/preview');
      await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
      const preview = await response;
      expect(preview.ok()).toBe(true);
      const { samples } = (await preview.json()) as { samples: { channel: string }[] };
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      return samples.map(sample => sample.channel).sort();
    };

    expect(await previewChannels()).toEqual(['*', 'print', 'web']);

    await page.getByRole('combobox', { name: 'Channel' }).click();
    await page.getByRole('option', { name: 'Web shop' }).click();
    // The channel is a filter of the list, and another filter starts the selection over
    const select = page.getByRole('checkbox', { name: `Select ${title}`, exact: true });
    await expect(select).not.toBeChecked();
    await select.click();
    expect(await previewChannels()).toEqual(['web']);
  } finally {
    expect((await page.request.delete(`${base}/entities/${id}`)).ok()).toBe(true);
  }
});

test('shows the grid channel in the bulk action dialog', async ({ page }) => {
  await page.getByRole('checkbox', { name: 'Select all on this page' }).check();
  await page.getByRole('button', { name: 'Bulk edit', exact: true }).click();
  const gridChannel = page.getByRole('combobox', { name: 'Content for' });
  const dialog = page.getByRole('dialog', { name: 'Bulk action' });
  const openFindReplace = async () => {
    await page.getByRole('button', { name: 'Bulk action', exact: true }).click();
    await dialog.getByRole('button', { name: 'Find & replace' }).click();
  };

  await openFindReplace();
  await expect(dialog).toContainText('Shared');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await gridChannel.click();
  await page.getByRole('option', { name: 'Web shop' }).click();
  await openFindReplace();
  await expect(dialog).toContainText('Web shop');
});

test('sets content for a catalog, which its channels show', async ({ page, browser }) => {
  const base = '/api/workspaces/default';
  const send = async <T = { id: string }>(
    method: 'post' | 'put' | 'patch',
    path: string,
    data: unknown
  ) => {
    const response = await page.request[method](path, { data });
    expect(response.ok(), `${method} ${path}`).toBe(true);
    return (await response.json()) as T;
  };
  const entityTypeId = new URL(page.url()).pathname.split('/').at(-1);
  const attributes = (await (await page.request.get(`${base}/attributes`)).json()) as {
    code: string;
    id: string;
  }[];
  const idOf = (code: string) => attributes.find(attribute => attribute.code === code)!.id;
  const { id } = await send('post', `${base}/entities`, {
    entity_type_id: entityTypeId,
    catalog_codes: ['retail'],
    values: [
      { attribute_id: idOf('name'), locale: 'en', value: 'Catalog content fixture' },
      { attribute_id: idOf('short_description'), locale: 'en', value: 'For everyone' }
    ]
  });

  try {
    await page.goto(`/default/catalog/${entityTypeId}/${id}`);
    const pick = async (on: typeof page, name: string) => {
      await on.getByRole('combobox', { name: 'Content for' }).click();
      await on.getByRole('option', { name, exact: true }).click();
    };
    const description = page.getByLabel('Short description', { exact: true });
    await pick(page, 'Retail (all channels)');
    await description.fill('For retail');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();

    await pick(page, 'Web shop · Retail');
    await expect(description).toHaveValue('For retail');
    await expect(page.getByText('Shown from: en · Catalog: Retail.')).toBeVisible();
    await pick(page, 'Print catalogue');
    await expect(description).toHaveValue('For everyone');

    // The record list shows the channel below its catalog
    await page.goto(`/default/catalog/${entityTypeId}`);
    await page.getByRole('combobox', { name: 'Channel' }).click();
    const retail = page.getByRole('group', { name: 'Retail' });
    await retail.getByRole('option', { name: 'Web shop', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Channel' })).toHaveText(/Web shop · Retail/);

    // Someone limited to the catalog starts there, and only reads what others share
    const credentials = { username: 'retail-editor', password: 'orange-kettle-42' };
    const user = await send('post', '/api/users', credentials);
    await send('put', `${base}/members/${user.id}`, {
      scoped_roles: [{ role: 'editor', catalogs: ['retail'] }]
    });
    const limited = await browser.newPage({ storageState: { cookies: [], origins: [] } });
    const login = await limited.request.post('/api/auth/login', { data: credentials });
    expect(login.ok()).toBe(true);
    await limited.goto(`/default/catalog/${entityTypeId}/${id}`);
    await expect(limited.getByRole('combobox', { name: 'Content for' })).toHaveText(
      /Retail \(all channels\)/
    );
    await expect(limited.getByLabel('Short description', { exact: true })).toHaveValue(
      'For retail'
    );
    await pick(limited, 'Shared');
    const shared = limited.getByLabel('Short description', { exact: true });
    await expect(shared).toHaveValue('For everyone');
    await expect(shared).not.toBeEditable();
    await limited.close();
  } finally {
    await page.request.delete(`${base}/entities/${id}`);
  }
});

test('overrides a variant catalog and restores inheritance', async ({ page }) => {
  const product = page.getByRole('link', { name: 'Merino Crew Sweater', exact: true });
  const href = (await product.getAttribute('href'))!;
  const rootId = href.split('/').at(-1)!;
  const base = '/api/workspaces/default/entities';
  const tree = (await (await page.request.get(`${base}/${rootId}/tree`)).json()) as {
    items: { id: string; level: number }[];
  };
  const variant = tree.items.find(item => item.level === 2)!;
  const settings = (await (
    await page.request.get(`${base}/${variant.id}/catalog-assortment`)
  ).json()) as { code: string; label: string; inherited: boolean; editable: boolean }[];
  const catalog = settings.find(item => item.inherited && item.editable)!;
  await page.goto(href.replace(rootId, variant.id));
  await page.getByRole('link', { name: 'Classification', exact: true }).click();
  const control = page.getByRole('button', { name: catalog.label, exact: true });
  await expect(control).toContainText('Inherit');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  try {
    await control.click();
    await page.getByRole('menuitem', { name: 'Exclude', exact: true }).click();
    await expect(control).toContainText('Exclude');
    await save.click();
    await expect
      .poll(async () =>
        (
          (await (await page.request.get(`${base}/${variant.id}/catalogs`)).json()) as {
            code: string;
          }[]
        ).some(item => item.code === catalog.code)
      )
      .toBe(false);
    await control.click();
    await page.getByRole('menuitem', { name: 'Inherit', exact: true }).click();
    await expect(control).toContainText('Inherit');
    await save.click();
    await expect
      .poll(async () =>
        (
          (await (await page.request.get(`${base}/${variant.id}/catalogs`)).json()) as {
            code: string;
          }[]
        ).some(item => item.code === catalog.code)
      )
      .toBe(true);
  } finally {
    await page.request.put(`${base}/${variant.id}/catalogs/${catalog.code}`, {
      data: { mode: 'inherit' }
    });
  }
});

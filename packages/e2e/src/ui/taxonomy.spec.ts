import { expect, type Page, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { importTaxonomy } from '../../../server/src/domain/categories/taxonomy/importTaxonomy';
import { readTaxonomy } from '../../../server/src/domain/categories/taxonomy/readTaxonomy';
import { createTaxonomyImportJob } from '../../../server/src/domain/categories/taxonomy/taxonomyImportJob';
import { e2eEnv } from '../support/env';

const file = (version: number, ...lines: string[]) => ({
  name: `taxonomy-${version}.txt`,
  mimeType: 'text/plain',
  buffer: Buffer.from(
    [`# Google_Product_Taxonomy_Version: ${version}`, ...lines].join('\n'),
    'utf8'
  )
});

const V1 = file(1, '1 - Apparel', '2 - Apparel > Gaiters', '3 - Apparel > Socks');
const V2 = file(
  2,
  '1 - Apparel',
  '3 - Apparel > Socks',
  '4 - Apparel > Gaiter Covers',
  '5 - Leg Protectors'
);

/** Runs the queued import while the dialog waits for it. */
const runImport = async (page: Page) => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [createTaxonomyImportJob(db)],
    id: 'taxonomy-e2e',
    name: 'Taxonomy test worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  try {
    await expect
      .poll(async () => {
        await server.poll();
        await server.idle();
        return page.getByRole('dialog').count();
      })
      .toBe(0);
  } finally {
    await db.core.close();
  }
};

test('imports a taxonomy, maps to it and moves the mapping to a new version', async ({ page }) => {
  await page.goto('/default/category-trees');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import taxonomy' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Google test');
  await dialog.locator('input[type=file]').setInputFiles(V1);
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await runImport(page);
  await expect(page.getByRole('heading', { name: 'Google test' })).toBeVisible();

  // Find a category in the imported tree with the keyboard
  const sidebar = page.getByRole('navigation', { name: 'Categories' });
  const search = page.getByRole('searchbox', { name: 'Find category' });
  await expect(sidebar.getByRole('link', { name: 'Apparel' })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'Gaiters' })).toHaveCount(0);
  await search.fill('nothing like it');
  await expect(sidebar.getByText('No categories match.')).toBeVisible();
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await search.fill('gait');
  await expect(sidebar.getByRole('link')).toHaveText(['Google test', 'Apparel', 'Gaiters']);
  await search.press('ArrowDown');
  await expect(sidebar.getByRole('link', { name: 'Apparel' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(sidebar.getByRole('link', { name: 'Gaiters' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Gaiters' })).toBeVisible();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  // The whole tree is back, opened down to the category
  await expect(sidebar.getByRole('link')).toHaveText([
    'Google test',
    'Apparel',
    'Gaiters',
    'Socks'
  ]);
  await page.reload();
  await expect(sidebar.getByRole('link')).toHaveText([
    'Google test',
    'Apparel',
    'Gaiters',
    'Socks'
  ]);

  // Map a category of the master taxonomy
  await page.goto('/default/category-trees/master');
  const trees = await (await page.request.get('/api/workspaces/default/category-trees')).json();
  const master = trees.find((tree: { kind: string }) => tree.kind === 'master');
  const [category] = await (
    await page.request.get(`/api/workspaces/default/category-trees/${master.code}/categories`)
  ).json();
  const created = await page.request.post('/api/workspaces/default/channels', {
    data: {
      code: 'google_test',
      label: 'Test ads',
      category_trees: [{ tree_code: 'google_test', role: 'classification' }],
      requires_category: true
    }
  });
  expect(created.status()).toBe(201);
  await page.goto(`/default/category-trees/${master.code}/${category.id}`);
  // The category shows what it holds, and renaming and moving are separate actions
  await expect(page.getByText('Variants', { exact: true })).toBeVisible();
  await expect(page.getByText('Incomplete', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  const moveDialog = page.getByRole('dialog', { name: /^Move / });
  await expect(moveDialog.getByRole('textbox', { name: 'Name' })).toHaveCount(0);
  await moveDialog.getByRole('button', { name: 'Cancel' }).click();
  const mappings = page.getByRole('region', { name: 'Channel mappings' });
  const ads = mappings.getByRole('listitem').filter({ hasText: 'Test ads' });
  await expect(ads.getByText('Requires a category')).toBeVisible();
  await expect(ads.getByText(/products? will be held back from export/)).toBeVisible();
  await ads.getByRole('button', { name: 'Edit for Test ads: Google test' }).click();
  const mapDialog = page.getByRole('dialog', { name: 'Edit mappings' });
  await mapDialog.getByRole('combobox', { name: 'Search Google test' }).fill('Gait');
  await page.getByRole('option', { name: 'Apparel › Gaiters (2)' }).click();
  await mapDialog.getByRole('button', { name: 'Save' }).click();
  await expect(ads.getByText('Apparel › Gaiters', { exact: true })).toBeVisible();
  await expect(ads.getByText(/held back from export/)).toHaveCount(0);

  // A new version removes the mapped category
  await page.goto('/default/category-trees/google_test');
  await page.getByRole('button', { name: 'Import new version' }).click();
  const next = page.getByRole('dialog', { name: 'Import new version' });
  await next.locator('input[type=file]').setInputFiles(V2);
  await next.getByRole('button', { name: 'Import', exact: true }).click();
  await runImport(page);
  await expect(page.getByRole('link', { name: '1 → 2' })).toBeVisible();
  // Every tree tells that the new version waits for a decision
  await page.getByRole('combobox', { name: 'Category tree' }).click();
  await page.getByRole('option', { name: /\(master\)/ }).click();
  await expect(page.getByText('Google test has a new version, 2.')).toBeVisible();
  await expect(page.getByText('1 item needs a decision')).toBeVisible();
  await page.getByRole('link', { name: 'Review Google test' }).click();
  await expect(page.getByRole('radio', { name: /Leg Protectors/ })).toHaveCount(0);
  await page.getByRole('radio', { name: /Gaiter Covers/ }).check();
  await page.getByRole('button', { name: 'Suggest with AI for Apparel › Gaiters' }).click();
  const recommendation = page.getByRole('radio', { name: /Leg Protectors.*AI recommended/ });
  await expect(recommendation).toBeVisible();
  await expect(recommendation).not.toBeChecked();
  await expect(page.getByRole('radio', { name: /Gaiter Covers/ })).toBeChecked();
  await recommendation.check();
  await page.getByRole('button', { name: 'Apply 1 decision' }).click();
  await expect(page.getByText('Nothing to decide')).toBeVisible();

  await page.goto(`/default/category-trees/${master.code}/${category.id}`);
  await expect(
    page
      .getByRole('region', { name: 'Channel mappings' })
      .getByText('Leg Protectors', { exact: true })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Review Google test' })).toHaveCount(0);
});

test('makes merges certain with a change list, and applies what it pre-selects', async ({
  page
}) => {
  const base = '/api/workspaces/default';
  const tree = `list_${Date.now()}`;
  const V1 = file(1, '1 - Lamps', '2 - Lamps > Headlamps', '3 - Lamps > Flashlight Headlamps');
  const V2 = file(2, '1 - Lamps', '4 - Lamps > Flashlights & Headlamps', '5 - Lamps > Torches');
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  try {
    for (const { buffer } of [V1, V2]) {
      const { parsed, hash } = readTaxonomy('google', buffer);
      await db.core.transaction(tx =>
        importTaxonomy(
          tx,
          { workspaceId: 'default' },
          {
            workspaceId: 'default',
            treeCode: tree,
            label: 'List test',
            source: 'google',
            parsed,
            hash,
            retireOldIdsOn: null,
            now: new Date()
          }
        )
      );
      if (buffer !== V1.buffer) continue;
      const old = (await db.categories.listCategories('default', tree)).find(
        category => category.external_id === '2'
      )!;
      const own = `own_${tree}`;
      await page.request.post(`${base}/category-trees`, { data: { code: own, label: own } });
      const mine = await (
        await page.request.post(`${base}/category-trees/${own}/categories`, {
          data: { code: 'lights', label: 'Lights' }
        })
      ).json();
      const mapped = await page.request.put(`${base}/categories/${mine.id}/mappings/${tree}`, {
        data: { target_id: old.id }
      });
      expect(mapped.ok(), await mapped.text()).toBe(true);
    }
  } finally {
    await db.core.close();
  }

  const [update] = await (await page.request.get(`${base}/category-trees/${tree}/updates`)).json();
  await page.goto(`/default/category-trees/${tree}/updates/${update.id}`);
  await expect(page.getByRole('heading', { name: 'Likely merged' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply 0 decisions' })).toBeDisabled();

  await page.locator('input[type=file]').setInputFiles({
    name: 'changes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('old_id,new_id\n2,5\n3,5\n99,5\n')
  });
  await expect(page.getByText('Using changes.csv.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Merged', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Likely merged' })).toHaveCount(0);
  await expect(
    page.getByRole('row', { name: '4 99 5 The old id is not in the previous version' })
  ).toBeVisible();
  await expect(page.getByRole('radio', { name: /Torches.*In the change list/ })).toBeChecked();
  await page.getByRole('button', { name: 'Apply 1 decision' }).click();
  await expect(page.getByText('Nothing to decide')).toBeVisible();
});

test('places a category in several places of a navigation tree', async ({ page }) => {
  const base = '/api/workspaces/default';
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${base}${path}`, { data });
    expect(response.status()).toBe(201);
    return response.json();
  };
  await post('/category-trees', { code: 'site_test', label: 'Site test' });
  for (const label of ['Menswear', 'Womenswear']) {
    await post('/category-trees/site_test/categories', { code: label.toLowerCase(), label });
  }
  await post('/channels', {
    code: 'site_test',
    label: 'Test site',
    category_trees: [{ tree_code: 'site_test', role: 'navigation' }]
  });
  const [category] = await (
    await page.request.get(`${base}/category-trees/master/categories`)
  ).json();
  await page.goto(`/default/category-trees/master/${category.id}`);
  const site = page
    .getByRole('region', { name: 'Channel mappings' })
    .getByRole('listitem')
    .filter({ hasText: 'Test site' });
  await expect(site.getByText('Optional')).toBeVisible();
  await site.getByRole('button', { name: 'Edit for Test site: Site test' }).click();
  const placesDialog = page.getByRole('dialog', { name: 'Edit mappings' });
  for (const label of ['Menswear', 'Womenswear']) {
    await placesDialog.getByRole('combobox', { name: 'Search Site test' }).fill(label);
    await page.getByRole('option', { name: label, exact: true }).click();
    await expect(placesDialog.getByText(label, { exact: true })).toBeVisible();
  }
  await placesDialog.getByRole('button', { name: 'Remove Menswear' }).click();
  await expect(placesDialog.getByText('Menswear', { exact: true })).toHaveCount(0);
  await placesDialog.getByRole('button', { name: 'Save' }).click();
  await expect(placesDialog).toHaveCount(0);
  await expect(site.getByText('Womenswear', { exact: true })).toBeVisible();
  await expect(site.getByText('Menswear', { exact: true })).toHaveCount(0);

  // The category it is placed in shows where it comes from
  const placed = (
    (await (await page.request.get(`${base}/category-trees/site_test/categories`)).json()) as {
      id: string;
      label: string;
    }[]
  ).find(item => item.label === 'Womenswear')!;
  await page.goto(`/default/category-trees/site_test/${placed.id}`);
  const mappedFrom = page.getByRole('region', { name: 'Mapped from' });
  await expect(mappedFrom.getByRole('link', { name: category.label })).toBeVisible();
});

test('finds a category of an own tree and opens its path', async ({ page }) => {
  const base = '/api/workspaces/default/category-trees';
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${base}${path}`, { data });
    expect(response.status()).toBe(201);
    return response.json();
  };
  await post('', { code: 'find_test', label: 'Find test' });
  const fruit = await post('/find_test/categories', { code: 'fruit', label: 'Fruit' });
  await post('/find_test/categories', { code: 'apples', label: 'Äpplen', parent_id: fruit.id });
  await post('/find_test/categories', { code: 'tools', label: 'Tools' });

  await page.goto('/default/category-trees/find_test');
  const sidebar = page.getByRole('navigation', { name: 'Categories' });
  const search = page.getByRole('searchbox', { name: 'Find category' });
  await sidebar.getByRole('button', { name: 'Collapse Fruit' }).click();
  await expect(sidebar.getByRole('link', { name: 'Äpplen' })).toHaveCount(0);

  await search.fill('äpp');
  await expect(sidebar.getByRole('link')).toHaveText(['Find test', 'Fruit', 'Äpplen']);
  // Enter opens the best match
  await search.press('Enter');
  await expect(page.getByRole('heading', { name: 'Äpplen' })).toBeVisible();
  await expect(sidebar.getByRole('link')).toHaveText([
    'Find test',
    'Fruit',
    'Äpplen',
    'Tools',
    'Uncategorised'
  ]);
});

test('adds products to a category from its page, and removes one with undo', async ({ page }) => {
  const base = '/api/workspaces/default';
  const unique = Date.now();
  const name = `E2E Spade ${unique}`;
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${base}${path}`, { data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const tree = `products_${unique}`;
  await post('/category-trees', { code: tree, label: 'Products test' });
  const categories = `/category-trees/${tree}/categories`;
  const garden = await post(categories, { code: 'garden', label: 'Garden' });
  const sale = await post(categories, { code: 'sale', label: 'Sale' });
  const smart = async (entity_type_id: string) =>
    post(categories, {
      code: 'smart',
      label: 'Smart',
      rule: { entity_type_id, q: name }
    });

  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  const [typeId, entityId] = new URL(page.url()).pathname.split('/').slice(-2);
  await post(`/entities/${entityId}/categories`, { category_id: sale.id });

  await page.goto(`/default/category-trees/${tree}/${garden.id}`);
  const products = page.getByRole('region', { name: 'Products' });
  await expect(products.getByText('No products are placed in this category.')).toBeVisible();
  await products.getByRole('button', { name: 'Add products' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('searchbox', { name: 'Find products' }).fill(name);
  await dialog.getByRole('checkbox', { name }).click();
  await dialog.getByRole('button', { name: 'Add 1 product' }).click();
  await expect(dialog).toBeHidden();

  const row = products.getByRole('row').filter({ hasText: name });
  await expect(row.getByRole('link', { name: 'Sale' })).toBeVisible();
  await products.getByRole('button', { name: `Remove ${name} from the category` }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row).toBeVisible();
  await row.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

  // The records of a smart category are listed with the same details, and excluded instead of removed
  const follows = await smart(typeId!);
  await page.goto(`/default/category-trees/${tree}/${follows.id}`);
  await expect(row).toBeVisible();
  await expect(row.getByRole('link', { name: 'Garden' })).toBeVisible();
  await expect(row).toContainText('By rule');
  await expect(products.getByRole('button', { name: /^Remove/ })).toHaveCount(0);
});

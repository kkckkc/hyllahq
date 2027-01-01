import { expect, type Page, test } from '@playwright/test';
import { testPdf } from '../../../server/src/domain/ai/testPdf';

const base = '/api/workspaces/default';

const post = async (page: Page, path: string, data: unknown) => {
  const response = await page.request.post(`${base}/${path}`, { data });
  await expect(response).toBeOK();
  return (await response.json()) as { id: string };
};

const upload = async (page: Page, name: string) => {
  const response = await page.request.post(`${base}/assets`, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${name}"`
    },
    data: Buffer.from(testPdf([name]))
  });
  await expect(response).toBeOK();
  return ((await response.json()) as { id: string }).id;
};

/** An entity type with an asset reference and a text, and two assets to choose from. */
const setUp = async (page: Page) => {
  const unique = `${Date.now()}`;
  const label = `Diagram ${unique}`;
  const group = await post(page, 'attribute-groups', { code: `ref_${unique}`, label: 'Pictures' });
  const attribute = (code: string, name: string, type: string) =>
    post(page, 'attributes', {
      code: `ref_${code}_${unique}`,
      label: name,
      type,
      config: {},
      group_ids: [group.id]
    });
  const diagram = await attribute('diagram', label, 'asset_reference');
  const note = await attribute('note', 'Remark', 'text');
  const type = await post(page, 'entity-types', {
    code: `ref_${unique}`,
    label: 'Referring item',
    base_group_ids: [group.id]
  });
  const first = { name: `ref-first-${unique}.pdf`, id: '' };
  const second = { name: `ref-second-${unique}.pdf`, id: '' };
  first.id = await upload(page, first.name);
  second.id = await upload(page, second.name);
  const addressOf = (entityId: string, attributeId: string) =>
    `${base}/entities/${entityId}/values/${attributeId}/*/*/*`;
  const field = page.getByRole('group', { name: label, exact: true });
  return {
    label,
    field,
    typeId: type.id,
    diagramId: diagram.id,
    first,
    second,
    read: (entityId: string) => page.request.get(addressOf(entityId, diagram.id)),
    readNote: (entityId: string) => page.request.get(addressOf(entityId, note.id)),
    /** A record that holds the value, opened in the editor. */
    openWith: async (value: string | null) => {
      const record = await post(page, 'entities', {
        entity_type_id: type.id,
        values:
          value === null
            ? []
            : [{ attribute_id: diagram.id, locale: '*', catalog: '*', channel: '*', value }]
      });
      await page.goto(`/default/catalog/${type.id}/${record.id}`);
      await expect(field).toBeVisible();
      return record.id;
    }
  };
};

const save = async (page: Page) => {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('No unsaved changes', { exact: true })).toBeVisible();
};

test('picks an asset for a new record, replaces it by keyboard and clears it', async ({ page }) => {
  const { field, typeId, first, second, read } = await setUp(page);
  const dialog = page.getByRole('dialog', { name: 'Choose asset' });

  await page.goto(`/default/catalog/${typeId}/new`);
  await expect(field).toContainText('No asset');
  await field.getByRole('button', { name: 'Choose asset' }).click();
  await dialog.getByRole('searchbox', { name: 'Library' }).fill(first.name);
  await expect(dialog.getByRole('button', { name: second.name })).toHaveCount(0);
  await dialog.getByRole('button', { name: first.name }).click();
  await expect(dialog).toBeHidden();
  await expect(field).toContainText(first.name);
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page).not.toHaveURL(/\/new$/);
  const entityId = new URL(page.url()).pathname.split('/').at(-1)!;
  expect(((await (await read(entityId)).json()) as { value: unknown }).value).toBe(first.id);

  await expect(field).toContainText(first.name);
  await expect(field).not.toContainText(first.id);
  const replace = field.getByRole('button', { name: 'Replace' });
  await replace.focus();
  await page.keyboard.press('Enter');
  const search = dialog.getByRole('searchbox', { name: 'Library' });
  await search.focus();
  await page.keyboard.type(second.name);
  const found = dialog.getByRole('button', { name: second.name });
  await expect(dialog.getByRole('button', { name: first.name })).toHaveCount(0);
  await expect(found).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(found).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(replace).toBeFocused();
  await expect(field).toContainText(second.name);
  await save(page);
  await page.reload();
  await expect(field).toContainText(second.name);

  await field.getByRole('button', { name: 'Clear' }).click();
  await expect(field).toContainText('No asset');
  await expect(field.getByRole('button', { name: 'Choose asset' })).toBeFocused();
  await save(page);
  await page.reload();
  await expect(field).toContainText('No asset');
});

test('keeps the keys pressed in the picker from the record', async ({ page }) => {
  const { label, field, first, openWith } = await setUp(page);
  await openWith(first.id);
  const replace = field.getByRole('button', { name: 'Replace' });
  const dialog = page.getByRole('dialog', { name: 'Choose asset' });
  const comments = page.getByRole('combobox', { name: `New comment on ${label}` });
  await replace.click();
  const chosen = dialog.getByRole('button', { name: first.name });
  await expect(chosen).toHaveAttribute('aria-pressed', 'true');
  await chosen.focus();
  await page.keyboard.press('c');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(replace).toBeFocused();
  await expect(comments).toHaveCount(0);
  // On the field itself the key still starts a comment
  await page.keyboard.press('c');
  await expect(comments).toBeVisible();
});

test('keeps the value of an asset that is gone or cannot be loaded', async ({ page }) => {
  const { field, first, openWith, read, readNote } = await setUp(page);
  const gone = 'no-such-asset';
  const entityId = await openWith(gone);
  await expect(field.getByRole('alert')).toContainText('This asset no longer exists.');
  await expect(field).toContainText(gone);
  await page.getByLabel('Remark', { exact: true }).fill('Checked');
  await save(page);
  expect(((await (await readNote(entityId)).json()) as { value: unknown }).value).toBe('Checked');
  expect(((await (await read(entityId)).json()) as { value: unknown }).value).toBe(gone);

  const url = `**/assets/${first.id}`;
  await page.route(url, route => route.fulfill({ status: 500, json: {} }));
  await openWith(first.id);
  await expect(field.getByRole('alert')).toContainText('The asset could not be loaded.');
  await page.unroute(url);
  await field.getByRole('button', { name: 'Try again' }).click();
  await expect(field).toContainText(first.name);
});

test('shows the asset without actions when the field is read-only', async ({ page }) => {
  const { field, first, diagramId, openWith } = await setUp(page);
  await openWith(first.id);
  const owned = await page.request.patch(`${base}/attributes/${diagramId}`, {
    data: { sources: ['import:*', 'ui'] }
  });
  await expect(owned).toBeOK();
  await page.reload();
  await expect(field).toContainText(first.name);
  await expect(field.getByRole('button')).toHaveCount(0);
});

test('picks an asset in the bulk action dialog, which stays open', async ({ page }) => {
  const { label, typeId, first, openWith } = await setUp(page);
  await openWith(null);
  await page.goto(`/default/catalog/${typeId}`);
  await page.getByRole('checkbox').nth(1).click();
  await page.getByRole('button', { name: 'Bulk action' }).click();
  const bulk = page.getByRole('dialog', { name: 'Bulk action' });
  await bulk.getByRole('combobox', { name: 'Attribute' }).click();
  await page.getByRole('option', { name: label, exact: true }).click();
  await bulk.getByRole('button', { name: 'Choose asset' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose asset' });
  await picker.getByRole('button', { name: first.name }).click();
  await expect(picker).toBeHidden();
  await expect(bulk.getByRole('group', { name: label, exact: true })).toContainText(first.name);
});

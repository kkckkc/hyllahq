import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createBulkActionJobs } from '../../../server/src/domain/bulkActions/bulkJobs';
import { e2eEnv } from '../support/env';

const base = '/api/workspaces/default';

const runJobs = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: createBulkActionJobs(db),
    id: 'proposed-runs-e2e',
    name: 'Proposed runs test worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  try {
    await server.poll();
    await server.idle();
  } finally {
    await db.core.close();
  }
};

test('a bulk action under a change policy is proposed, and approved together', async ({ page }) => {
  const post = async <T>(path: string, data: unknown) => {
    const response = await page.request.post(`${base}${path}`, { data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as T;
  };
  const get = async <T>(path: string) =>
    (await (await page.request.get(`${base}${path}`)).json()) as T;
  const setPolicy = async (groups: string[]) =>
    expect(
      (
        await page.request.put(`${base}/change-policy`, {
          data: { role_ids: [], user_ids: [], attribute_group_ids: groups }
        })
      ).ok()
    ).toBe(true);

  const types = await get<{ id: string; code: string }[]>('/entity-types');
  const product = types.find(type => type.code === 'product')!;
  const attributes =
    await get<{ id: string; code: string; localizable: boolean; group_ids: string[] }[]>(
      '/attributes'
    );
  const brand = attributes.find(attribute => attribute.code === 'brand')!;
  const name = `E2E Proposed ${Date.now()}`;
  const { id } = await post<{ id: string }>('/entities', { entity_type_id: product.id });
  // One value inside the covered group and one outside it, both to be changed by the same action
  const title = attributes.find(attribute => attribute.code === 'name')!;
  const group = await post<{ id: string }>('/attribute-groups', {
    code: `reviewed_${Date.now()}`,
    label: 'Reviewed'
  });
  const setGroups = async (groups: string[]) =>
    expect(
      (
        await page.request.patch(`${base}/attributes/${brand.id}`, { data: { group_ids: groups } })
      ).ok()
    ).toBe(true);
  for (const attribute of [title, brand]) {
    const locale = attribute.localizable ? 'en' : '*';
    const response = await page.request.put(
      `${base}/entities/${id}/values/${attribute.id}/${locale}/*/*`,
      { data: { value: name } }
    );
    expect(response.ok(), await response.text()).toBe(true);
  }
  await setGroups([...brand.group_ids, group.id]);
  await setPolicy([group.id]);

  try {
    await page.goto(`/default/catalog/${product.id}`);
    await page.getByLabel('Search records').fill(name);
    await page.getByRole('checkbox', { name: `Select ${name}` }).click();
    await page.getByRole('button', { name: 'Bulk action' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Find & replace' }).click();
    await dialog.getByLabel('Find', { exact: true }).fill('Proposed');
    await dialog.getByLabel('Replace with').fill('Approved');
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await expect(
      dialog.getByText(
        'On 1 record, 1 value will change now and 1 value will be proposed for review.'
      )
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Change 1 record' }).click();
    await dialog.getByRole('button', { name: 'Open in Background jobs' }).click();
    await expect(page).toHaveURL(/run=/);
    const run = { id: new URL(page.url()).searchParams.get('run')! };
    await runJobs();
    await page.reload();
    const detail = page.getByRole('complementary', { name: 'Job detail' });
    await expect(detail.getByText('Proposed', { exact: true })).toBeVisible();

    // The seeded admin approves alone, so their own proposals wait for them
    await page.goto('/default/changes');
    const runs = page.getByRole('list', { name: 'Proposed by rules, bulk actions and imports' });
    await expect(runs.getByText('1 request waits for you')).toBeVisible();
    await runs.getByRole('button', { name: 'Review' }).click();
    await expect(page).toHaveURL(new RegExp(`run=${run.id}`));
    await page.getByRole('button', { name: 'Approve all' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Approve 1 request' }).click();
    await expect(page).toHaveURL(/\/jobs/);
    await runJobs();
    await page.reload();
    await expect(detail.getByText('Decided', { exact: true })).toBeVisible();
    const value = await get<{ value: unknown }>(`/entities/${id}/values/${brand.id}/*/*/*`);
    expect(value.value).toBe(name.replace('Proposed', 'Approved'));
  } finally {
    await setPolicy([]);
    await setGroups(brand.group_ids);
    await page.request.delete(`${base}/attribute-groups/${group.id}`);
  }
});

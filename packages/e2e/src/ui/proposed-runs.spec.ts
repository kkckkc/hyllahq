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
  const attributes = await get<{ id: string; label: string; group_ids: string[] }[]>('/attributes');
  const brand = attributes.find(attribute => attribute.label === 'Brand')!;
  const name = `E2E Proposed ${Date.now()}`;
  const { id } = await post<{ id: string }>('/entities', { entity_type_id: product.id });
  await setPolicy(brand.group_ids.slice(0, 1));

  try {
    const action = { type: 'set', attribute_id: brand.id, value: name };
    const selection = { entity_type_id: product.id, ids: [id] };
    const run = await post<{ id: string; name: string }>('/bulk-actions', { selection, action });
    await runJobs();
    await page.goto(`/default/jobs?run=${run.id}`);
    const detail = page.getByRole('complementary', { name: 'Job detail' });
    await expect(detail.getByText('Proposed', { exact: true })).toBeVisible();

    // The seeded admin approves alone, so their own proposals wait for them
    await page.goto('/default/changes');
    const runs = page.getByRole('list', { name: 'Proposed by bulk actions and imports' });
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
    expect(value.value).toBe(name);
  } finally {
    await setPolicy([]);
  }
});

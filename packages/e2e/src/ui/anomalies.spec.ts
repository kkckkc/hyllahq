import { expect, type Page, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { askModel } from '../../../server/src/domain/ai/aiModel';
import { createAnomalyAiJob } from '../../../server/src/domain/anomalies/anomalyAiJob';
import { createAnomalyScanJob } from '../../../server/src/domain/anomalies/anomalyJob';
import { createMemoryStorage } from '../../../server/src/storage/memoryStorage';
import { e2eEnv } from '../support/env';

const base = '/api/workspaces/default';

/** Runs the scan that was asked for, and then the AI check it queues. */
const runScan = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const dependencies = {
    config: loadServerConfig(e2eEnv).ai,
    model: askModel,
    storage: createMemoryStorage()
  };
  const server = createJobServer({
    db,
    definitions: [createAnomalyScanJob(db, dependencies), createAnomalyAiJob(db, dependencies)],
    id: 'anomalies-e2e',
    name: 'Anomalies test worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  try {
    for (let run = 0; run < 2; run++) {
      await server.poll();
      await server.idle();
    }
  } finally {
    await db.core.close();
  }
};

const setAiCheck = async (page: Page, on: boolean) => {
  await page.goto('/default/settings/ai');
  const check = page.getByRole('checkbox', { name: /contradict each other/ });
  if ((await check.isChecked()) !== on) await check.click();
  if (on) await page.getByLabel('Maximum records per scan').fill('2000');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('AI settings saved')).toBeVisible();
};

// The model is a stub (see support/modelStub.mjs) that corrects the brand 'E2E polyester'
test('applies an obvious fix and one that AI found', async ({ page }) => {
  const list = async <T>(path: string) =>
    (await (await page.request.get(`${base}${path}`)).json()) as T[];
  const type = (await list<{ id: string; code: string }>('/entity-types')).find(
    item => item.code === 'product'
  )!;
  const attributes = await list<{ id: string; code: string }>('/attributes');
  const idOf = (code: string) => attributes.find(item => item.code === code)!.id;
  const create = async (name: string, brand: string) => {
    const created = await page.request.post(`${base}/entities`, {
      data: { entity_type_id: type.id }
    });
    expect(created.ok()).toBe(true);
    const { id } = (await created.json()) as { id: string };
    for (const [code, value] of [
      ['name', name],
      ['brand', brand]
    ] as const) {
      const saved = await page.request.put(`${base}/entities/${id}/values/${idOf(code)}/*/*/*`, {
        data: { value }
      });
      expect(saved.ok(), await saved.text()).toBe(true);
    }
  };
  const run = Date.now();
  await create(`E2E usual ${run}`, 'E2E Nordkap');
  await create(`E2E usual too ${run}`, 'E2E Nordkap');
  await create(`E2E odd ${run}`, 'E2E nordkap');
  await create(`E2E cotton shirt ${run}`, 'E2E polyester');

  await setAiCheck(page, true);
  await page.goto('/default/anomalies');
  await page.getByRole('button', { name: 'Scan now' }).click();
  await expect(page.getByRole('button', { name: 'Scanning…' })).toBeVisible();
  await runScan();
  await expect(page.getByRole('button', { name: 'Scan now' })).toBeVisible();

  await page.getByRole('combobox', { name: 'Kind' }).click();
  await page.getByRole('option', { name: 'Inconsistent spelling' }).click();
  const odd = page.getByRole('row').filter({ hasText: `E2E odd ${run}` });
  await expect(odd.getByRole('insertion')).toHaveText('E2E Nordkap');
  await odd.getByRole('button', { name: 'Apply the fix of' }).click();
  await expect(page.getByText('1 fix applied')).toBeVisible();
  await expect(odd).toBeHidden();

  await page.getByRole('combobox', { name: 'Kind' }).click();
  await page.getByRole('option', { name: 'Contradicts another value' }).click();
  const found = page.getByRole('row').filter({ hasText: `E2E cotton shirt ${run}` });
  await expect(found.getByText('AI', { exact: true })).toBeVisible();
  await expect(found.getByText('The name says cotton')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('anomalies.png'), fullPage: true });
  await found.getByRole('checkbox').click();
  await page.getByRole('button', { name: 'Apply fixes (1)' }).click();
  await expect(found).toBeHidden();

  // The other tests scan and suggest without it
  await setAiCheck(page, false);
});

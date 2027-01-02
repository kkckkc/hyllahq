import { test } from '@playwright/test';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { seedDemoReleases } from '../../../server/src/domain/releases/demoReleases';
import { adminUsername, e2eEnv } from '../support/env';
test('shots', async ({ page }) => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  await seedDemoReleases(
    db,
    loadServerConfig(e2eEnv),
    (await db.auth.getUserByUsername(adminUsername))!
  );
  await db.core.close();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1440, height: 620 });
  await page.goto('/default/releases');
  await page
    .getByRole('table')
    .getByRole('link', { name: 'Winter collection', exact: true })
    .click();
  await page.getByRole('region', { name: 'Delivery plan' }).getByRole('row').nth(3).waitFor();
  await page.waitForTimeout(800);
  await page.screenshot({ path: '/private/tmp/claude-501/s/246193442091/scratchpad/flush.png' });
});

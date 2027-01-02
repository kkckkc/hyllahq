import { test } from '@playwright/test';
test('shots', async ({ page }) => {
  const dir = '/private/tmp/claude-501/s/020142426601/scratchpad';
  for (const tab of ['import', 'export', 'sources', 'history']) {
    await page.goto(`/default/import-export?tab=${tab}`);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${dir}/${tab}.png` });
  }
});

import { test } from '@playwright/test';
test('shots', async ({ page }) => {
  const api = '/api/workspaces/default/channels';
  await page.request.post(api, { data: { code: 'shots', label: 'Shots', locale_codes: ['en'] } });
  await page.request.post(`${api}/shots/deliveries`, {
    data: {
      name: 'Shopping',
      method: 'file',
      format: 'google_xml',
      locale: 'en',
      follows: 'releases',
      output_template: [{ name: 'id', source: { type: 'entity_id' } }]
    }
  });
  await page.goto('/default/channels/shots?tab=targets');
  await page.getByRole('main').getByRole('link', { name: 'Shopping', exact: true }).click();
  await page.getByRole('combobox', { name: 'Column or field name' }).click();
  await page.getByRole('option').first().waitFor();
  await page.screenshot({ path: '/private/tmp/claude-501/s/567905501719/scratchpad/suggest.png' });
  await page.request.delete(`${api}/shots`);
});

import { expect, test } from '@playwright/test';

// The model is a stub (see support/modelStub.mjs) that answers 'Stub value' to everything
test('suggests a value, accepts it, and rejects another from the queue', async ({ page }) => {
  await page.goto('/default/settings/ai');
  await page.getByLabel('Model', { exact: true }).fill('stub-model');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('AI settings saved')).toBeVisible();

  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();
  const name = `E2E AI ${Date.now()}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

  const suggestBrand = async () => {
    await page.getByRole('button', { name: 'Suggest a value for Brand' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Suggest', exact: true }).click();
    return page.getByRole('region', { name: 'Suggested for Brand' });
  };

  const proposal = await suggestBrand();
  await expect(proposal.getByText('Stub value')).toBeVisible();
  await expect(proposal.getByText('AI · stub-model')).toBeVisible();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('');
  await proposal.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Stub value');
  await expect(proposal).toBeHidden();

  await expect((await suggestBrand()).getByText('Stub value').first()).toBeVisible();
  await page.goto('/default/changes?view=suggestions');
  await page.getByRole('checkbox', { name: 'Select all' }).click();
  await page.getByRole('button', { name: 'Reject selected' }).click();
  await expect(page.getByText('There are no AI suggestions to review.')).toBeVisible();
});

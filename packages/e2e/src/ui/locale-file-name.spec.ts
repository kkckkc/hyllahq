import { expect, test } from '@playwright/test';
import { testPdf } from '../../../server/src/domain/ai/testPdf';

const base = '/api/workspaces/default';
const TITLE = 'Trail Backpack 30L';

const pdf = (text: string) => Buffer.from(testPdf([text]));

test('shows the file name of a language version, truncated, and downloads it by that name', async ({
  page
}, testInfo) => {
  await page.goto('/default');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('link', { name: TITLE, exact: true }).click();
  await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible();
  const entityId = new URL(page.url()).pathname.split('/').at(-1)!;

  const name = `locale-file-${Date.now()}.pdf`;
  const uploaded = await page.request.post(`${base}/assets`, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${name}"`
    },
    data: pdf(name)
  });
  expect(uploaded.ok()).toBe(true);
  const { id } = (await uploaded.json()) as { id: string };
  const linked = await page.request.post(`${base}/entities/${entityId}/assets`, {
    data: { asset_id: id, role: 'certificate' }
  });
  expect(linked.ok()).toBe(true);
  await page.reload();

  await page
    .getByRole('navigation', { name: 'Record sections' })
    .getByRole('link', { name: /^Assets/ })
    .click();
  await page.getByRole('button', { name, exact: true }).click();
  const versions = page
    .getByRole('complementary', { name: 'Asset details' })
    .getByRole('region', { name: /language versions/i });

  const pick = async (button: string, file: string) => {
    const chooser = page.waitForEvent('filechooser');
    await versions.getByRole('button', { name: button, exact: true }).click();
    await (await chooser).setFiles({ name: file, mimeType: 'application/pdf', buffer: pdf(file) });
  };

  const long = `Skötselråd för ryggsäcken ${'med många detaljer '.repeat(5)}2026.pdf`;
  await pick('Upload', long);
  const link = versions.getByRole('link', { name: long, exact: true });
  await expect(link).toBeVisible();
  expect(await link.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  await expect(versions.getByText(/^[\d.,]+\s?(B|kB|KB)$/)).toBeVisible();
  await expect(versions.getByRole('button', { name: 'Remove', exact: true })).toBeInViewport();

  await link.hover();
  await expect(page.getByText(long, { exact: true })).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('file-name.png') });

  const download = page.waitForEvent('download');
  await link.click();
  expect((await download).suggestedFilename()).toBe(long);

  await pick('Replace', 'v2.pdf');
  await expect(versions.getByRole('link', { name: 'v2.pdf', exact: true })).toBeVisible();
  await expect(link).toBeHidden();
});

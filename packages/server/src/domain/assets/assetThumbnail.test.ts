import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderThumbnail } from './assetThumbnail';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const hasPoppler = spawnSync('pdftoppm', ['-v']).status === 0;

/** Two differently coloured pages with different orientations. */
const pdf = () => {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 400] /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 6 0 R >>',
    '<< /Length 24 >>\nstream\n1 0 0 rg 0 0 200 400 re f\nendstream',
    '<< /Length 24 >>\nstream\n0 0 1 rg 0 0 400 200 re f\nendstream'
  ];
  let content = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = content.length;
    content += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = content.length;
  content += `xref\n0 7\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return content;
};

describe('media thumbnails', () => {
  let directory: string;
  const signal = () => new AbortController().signal;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'hyllahq-thumbnail-test-'));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  it.skipIf(!hasFfmpeg)('renders a video frame in the thumbnail bounds', async () => {
    const path = join(directory, 'video.mp4');
    execFileSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=red:s=640x320:r=2',
      '-t',
      '1',
      '-c:v',
      'mpeg4',
      '-threads',
      '1',
      path
    ]);
    const thumbnail = await renderThumbnail(path, 'video/mp4', signal());
    expect(await sharp(thumbnail).metadata()).toMatchObject({
      format: 'webp',
      width: 400,
      height: 200
    });
  });

  it.skipIf(!hasPoppler)('renders the first page of a multipage PDF', async () => {
    const path = join(directory, 'document.pdf');
    await writeFile(path, pdf());
    const thumbnail = await renderThumbnail(path, 'application/pdf', signal());
    expect(await sharp(thumbnail).metadata()).toMatchObject({
      format: 'webp',
      width: 200,
      height: 400
    });
    const { channels } = await sharp(thumbnail).stats();
    expect(channels[0]!.mean).toBeGreaterThan(200);
    expect(channels[2]!.mean).toBeLessThan(30);
  });

  it.each(['video/mp4', 'application/pdf'])(
    'degrades when the renderer is missing for %s',
    async type => {
      vi.stubEnv('PATH', directory);
      await expect(
        renderThumbnail(join(directory, 'original'), type, signal())
      ).rejects.toMatchObject({
        message: expect.stringContaining('is unavailable')
      });
    }
  );
});

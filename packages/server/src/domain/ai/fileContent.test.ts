import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../../storage/memoryStorage';
import { streamOf } from '../../storage/fileStorage';
import { ASSET_SCOPE } from '../assets/assetService';
import { MAX_FILE_BYTES, MAX_IMAGE_SIDE, MAX_PDF_PAGES, readFileContent } from './fileContent';
import { testPdf, testScannedPdf } from './testPdf';

const read = async (contentType: string, bytes: Uint8Array, size = bytes.byteLength) => {
  const storage = createMemoryStorage();
  await storage.write('default', ASSET_SCOPE, 'file', streamOf(bytes));
  return readFileContent(storage, 'default', {
    file_key: 'file',
    content_type: contentType,
    size
  });
};

describe('reading a file for a model', () => {
  it('gives the text of a PDF', async () => {
    expect(await read('application/pdf', testPdf(['Brand: Nordkap', 'Weight: 2 kg']))).toEqual({
      kind: 'text',
      text: 'Brand: Nordkap\nWeight: 2 kg'
    });
  });

  it('gives an image as a JPEG no larger than it needs', async () => {
    const tiff = await sharp({
      create: { width: MAX_IMAGE_SIDE * 2, height: 100, channels: 3, background: '#000' }
    })
      .tiff()
      .toBuffer();
    const content = await read('image/tiff', new Uint8Array(tiff));
    if (content.kind !== 'image') throw new Error('Expected an image');
    expect(content.image.mimeType).toBe('image/jpeg');
    const metadata = await sharp(Buffer.from(content.image.data, 'base64')).metadata();
    expect(metadata).toMatchObject({ format: 'jpeg', width: MAX_IMAGE_SIDE });
  });

  it('says why a file cannot be read', async () => {
    await expect(read('application/pdf', new Uint8Array([1, 2, 3]))).rejects.toMatchObject({
      status: 'failed'
    });
    await expect(read('video/mp4', new Uint8Array([1]))).rejects.toMatchObject({
      status: 'unsupported'
    });
    await expect(read('application/pdf', testPdf(['x']), MAX_FILE_BYTES + 1)).rejects.toMatchObject(
      { status: 'too_large' }
    );
    await expect(
      read('application/pdf', new Uint8Array(MAX_FILE_BYTES + 1), 1)
    ).rejects.toMatchObject({ status: 'too_large' });
    await expect(read('application/pdf', testPdf([], MAX_PDF_PAGES + 1))).rejects.toMatchObject({
      status: 'too_large'
    });
  });

  it('gives the original PDF of an image-only document', async () => {
    const scan = await testScannedPdf();
    expect(await read('application/pdf', scan)).toEqual({
      kind: 'pdf',
      data: Buffer.from(scan).toString('base64')
    });
  });
});

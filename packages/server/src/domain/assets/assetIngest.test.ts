import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bytesOf } from '../../storage/fileStorage';
import { AssetUploadError, createIngest, sniffContentType } from './assetIngest';

const ascii = (text: string) => [...text].map(char => char.charCodeAt(0));

const SAMPLES: [string, number[]][] = [
  ['image/jpeg', [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, ...ascii('JFIF')]],
  ['image/png', [0x89, ...ascii('PNG'), 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]],
  ['image/webp', ascii('RIFF\x24\0\0\0WEBPVP8 ')],
  ['image/tiff', [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]],
  ['image/tiff', [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8]],
  ['video/mp4', [0, 0, 0, 0x20, ...ascii('ftypisom'), 0, 0, 2, 0]],
  ['video/mp4', [0, 0, 0, 0x18, ...ascii('ftypmp42')]],
  ['application/pdf', ascii('%PDF-1.7\n')]
];

const streamOfChunks = (...chunks: number[][]) =>
  new ReadableStream<Uint8Array>({
    start: controller => {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
      controller.close();
    }
  });

const ingest = async (maxBytes: number, ...chunks: number[][]) => {
  const { transform, result } = createIngest(maxBytes);
  const bytes = await bytesOf(streamOfChunks(...chunks).pipeThrough(transform));
  return { bytes, ...result() };
};

describe('sniffContentType', () => {
  it.each(SAMPLES)('recognises %s', (type, head) => {
    expect(sniffContentType(new Uint8Array(head))).toBe(type);
  });

  it.each([
    ['text', ascii('hello, world')],
    ['HEIC', [0, 0, 0, 0x18, ...ascii('ftypheic')]],
    ['QuickTime', [0, 0, 0, 0x14, ...ascii('ftypqt  ')]],
    ['GIF', ascii('GIF89a......')],
    ['a short file', [0xff, 0xd8]]
  ])('refuses %s', (_, head) => {
    expect(sniffContentType(new Uint8Array(head))).toBeNull();
  });
});

describe('createIngest', () => {
  const pdf = ascii('%PDF-1.7\n%âãÏÓ\n1 0 obj');

  it('passes the content through and notes its size, hash and type', async () => {
    const result = await ingest(1000, pdf.slice(0, 3), pdf.slice(3, 5), pdf.slice(5));

    expect([...result.bytes]).toEqual(pdf);
    expect(result.size).toBe(pdf.length);
    expect(result.contentType).toBe('application/pdf');
    expect(result.sha256).toBe(createHash('sha256').update(new Uint8Array(pdf)).digest('hex'));
  });

  it('tells the type of a file shorter than the sniffed head', async () => {
    const result = await ingest(1000, [0xff, 0xd8, 0xff, 0xdb]);

    expect(result.contentType).toBe('image/jpeg');
    expect(result.bytes.byteLength).toBe(4);
  });

  it('fails the stream once the content is too large', async () => {
    const chunk = Array.from({ length: 600 }, () => 0);
    const failure = ingest(1000, [...pdf, ...chunk], chunk, chunk);

    await expect(failure).rejects.toBeInstanceOf(AssetUploadError);
    await expect(failure).rejects.toMatchObject({ status: 413 });
  });

  it('fails the stream for an unsupported type, before passing anything on', async () => {
    const { transform } = createIngest(1000);
    const received: Uint8Array[] = [];
    const piped = streamOfChunks(ascii('<html><body>'))
      .pipeThrough(transform)
      .pipeTo(new WritableStream({ write: chunk => void received.push(chunk) }));

    await expect(piped).rejects.toMatchObject({ status: 415 });
    expect(received).toEqual([]);
  });

  it('refuses an empty file', async () => {
    await expect(ingest(1000)).rejects.toMatchObject({
      status: 400,
      message: 'The file is empty'
    });
  });
});

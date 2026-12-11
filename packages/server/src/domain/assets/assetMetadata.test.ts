import sharp, { type Sharp } from 'sharp';
import { describe, expect, it } from 'vitest';
import { streamOf } from '../../storage/fileStorage';
import { readImage, readMp4Duration, THUMBNAIL_SIZE } from './assetMetadata';

const ascii = (text: string) => [...text].map(char => char.charCodeAt(0));

const u32 = (value: number) => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff
];

const box = (type: string, content: number[]) => [
  ...u32(8 + content.length),
  ...ascii(type),
  ...content
];

/** A version 0 movie header: flags, creation, modification, timescale, duration, then the rest. */
const mvhd = (timescale: number, duration: number) =>
  box('mvhd', [
    0,
    0,
    0,
    0,
    ...u32(0),
    ...u32(0),
    ...u32(timescale),
    ...u32(duration),
    ...new Array(80).fill(0)
  ]);

const mvhd1 = (timescale: number, duration: bigint) => {
  const high = Number(duration >> 32n);
  const low = Number(duration & 0xffffffffn);
  return box('mvhd', [
    1,
    0,
    0,
    0,
    ...new Array(16).fill(0),
    ...u32(timescale),
    ...u32(high),
    ...u32(low),
    ...new Array(80).fill(0)
  ]);
};

const ftyp = box('ftyp', [...ascii('isom'), 0, 0, 2, 0, ...ascii('isomiso2mp41')]);

/** Splits bytes into chunks, as a network upload would arrive. */
const chunked = (bytes: number[], size: number) =>
  new ReadableStream<Uint8Array>({
    start: controller => {
      for (let offset = 0; offset < bytes.length; offset += size) {
        controller.enqueue(new Uint8Array(bytes.slice(offset, offset + size)));
      }
      controller.close();
    }
  });

describe('readMp4Duration', () => {
  it('reads the duration from a header before the media', async () => {
    const file = [
      ...ftyp,
      ...box('moov', [...box('trak', [1, 2, 3]), ...mvhd(1000, 42_500)]),
      ...box('mdat', new Array(5000).fill(7))
    ];

    expect(await readMp4Duration(chunked(file, 7))).toBe(42_500);
  });

  it('reads past the media to a header at the end', async () => {
    const file = [
      ...ftyp,
      ...box('free', []),
      ...box('mdat', new Array(100_000).fill(1)),
      ...box('moov', mvhd(90_000, 90_000 * 3))
    ];

    expect(await readMp4Duration(chunked(file, 4096))).toBe(3000);
  });

  it('reads a version 1 header and a 64-bit box size', async () => {
    const media = new Array(300).fill(0);
    const largeMdat = [...u32(1), ...ascii('mdat'), ...u32(0), ...u32(16 + media.length), ...media];
    const file = [...ftyp, ...largeMdat, ...box('moov', mvhd1(600, 600n * 61n))];

    expect(await readMp4Duration(chunked(file, 50))).toBe(61_000);
  });

  it('gives null when there is no header or the file is cut short', async () => {
    expect(await readMp4Duration(chunked([...ftyp, ...box('mdat', [1, 2])], 3))).toBeNull();
    expect(
      await readMp4Duration(chunked([...ftyp, ...box('mdat', [1, 2]).slice(0, 9)], 3))
    ).toBeNull();
    expect(await readMp4Duration(chunked(box('moov', box('mvhd', [0, 0])), 3))).toBeNull();
  });
});

describe('readImage', () => {
  const picture = (width: number, height: number) =>
    sharp({
      create: {
        width,
        height,
        channels: 3,
        background: { r: 40, g: 120, b: 60 }
      }
    });

  it.each([
    ['PNG', (image: Sharp) => image.png()],
    ['JPEG', (image: Sharp) => image.jpeg()],
    ['WebP', (image: Sharp) => image.webp()],
    ['TIFF', (image: Sharp) => image.tiff()]
  ])('reads the dimensions of a %s and makes a thumbnail', async (_, format) => {
    const file = await format(picture(1200, 600)).toBuffer();

    const info = await readImage(streamOf(new Uint8Array(file)));

    expect(info).toMatchObject({ width: 1200, height: 600 });
    const thumbnail = await sharp(info.thumbnail).metadata();
    expect(thumbnail).toMatchObject({
      format: 'webp',
      width: THUMBNAIL_SIZE,
      height: 200
    });
  });

  it('does not enlarge a small image', async () => {
    const file = await picture(40, 30).png().toBuffer();

    const thumbnail = await sharp(
      (await readImage(streamOf(new Uint8Array(file)))).thumbnail
    ).metadata();

    expect(thumbnail).toMatchObject({ width: 40, height: 30 });
  });

  it('gives the dimensions as shown for a rotated photo', async () => {
    const file = await picture(300, 100).jpeg().withMetadata({ orientation: 6 }).toBuffer();

    expect(await readImage(streamOf(new Uint8Array(file)))).toMatchObject({
      width: 100,
      height: 300
    });
  });

  it('refuses a damaged image', async () => {
    const file = await picture(300, 100).png().toBuffer();

    await expect(readImage(streamOf(new Uint8Array(file.subarray(0, 60))))).rejects.toMatchObject({
      status: 400
    });
  });
});

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { dHash, hammingDistance, HASH_HEIGHT, HASH_WIDTH } from './assetDuplicates';

const hashOf = async (image: Buffer) =>
  dHash(
    new Uint8Array(
      await sharp(image)
        .rotate()
        .greyscale()
        .resize(HASH_WIDTH, HASH_HEIGHT, { fit: 'fill' })
        .raw()
        .toBuffer()
    )
  );

// A picture with structure, so that the hash has bits to compare
const picture = (size: number) => {
  const shapes = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
    <rect width="400" height="300" fill="#ddd"/>
    <circle cx="120" cy="100" r="70" fill="#222"/>
    <rect x="220" y="140" width="140" height="120" fill="#777"/>
  </svg>`;
  return sharp(Buffer.from(shapes)).resize(size).png().toBuffer();
};

const other = () =>
  sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
      <rect width="400" height="300" fill="#111"/>
      <rect x="10" y="200" width="380" height="80" fill="#eee"/>
      <circle cx="320" cy="60" r="40" fill="#999"/>
    </svg>`)
  )
    .png()
    .toBuffer();

describe('hammingDistance', () => {
  it('counts the differing bits', () => {
    expect(hammingDistance('0000000000000000', '0000000000000000')).toBe(0);
    expect(hammingDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(hammingDistance('00000000000000f0', '000000000000000f')).toBe(8);
  });
});

describe('dHash', () => {
  it('is 16 hex digits', async () => {
    expect(await hashOf(await picture(400))).toMatch(/^[0-9a-f]{16}$/);
  });

  it('is close for a resized copy of an image', async () => {
    const original = await hashOf(await picture(400));
    const resized = await hashOf(await picture(150));
    expect(hammingDistance(original, resized)).toBeLessThanOrEqual(5);
  });

  it('is far for another image', async () => {
    const original = await hashOf(await picture(400));
    expect(hammingDistance(original, await hashOf(await other()))).toBeGreaterThan(5);
  });
});

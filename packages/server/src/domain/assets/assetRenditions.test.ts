import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { hasWhiteBackground, renderRendition } from './assetRenditions';

const solid = (width: number, height: number, background: string, format: 'png' | 'jpeg' = 'png') =>
  sharp({ create: { width, height, channels: 3, background } })
    [format]()
    .toBuffer();

/** A dark square on a white background. */
const onWhite = (background: string) =>
  sharp({ create: { width: 300, height: 200, channels: 3, background } })
    .composite([
      {
        input: { create: { width: 100, height: 100, channels: 3, background: '#203040' } },
        left: 100,
        top: 50
      }
    ])
    .png()
    .toBuffer();

describe('renderRendition', () => {
  it('fits an image inside the box without enlarging it', async () => {
    const source = await solid(3000, 1500, '#336699');
    const large = await renderRendition(source, {
      format: 'webp',
      max_width: 2000,
      max_height: 2000,
      fit: 'inside',
      quality: 80
    });
    expect(large).toMatchObject({ contentType: 'image/webp', width: 2000, height: 1000 });
    const small = await renderRendition(await solid(300, 200, '#336699'), {
      format: 'webp',
      max_width: 2000,
      max_height: 2000,
      fit: 'inside',
      quality: 80
    });
    expect([small.width, small.height]).toEqual([300, 200]);
  });

  it('fills the box exactly with cover', async () => {
    const rendered = await renderRendition(await solid(3000, 1500, '#336699'), {
      format: 'jpg',
      max_width: 1200,
      max_height: 1200,
      fit: 'cover',
      quality: 90
    });
    expect(rendered).toMatchObject({ contentType: 'image/jpeg', width: 1200, height: 1200 });
    expect((await sharp(rendered.bytes).metadata()).format).toBe('jpeg');
  });
});

describe('hasWhiteBackground', () => {
  it('is true for an object on white and false on another colour', async () => {
    expect(await hasWhiteBackground(await onWhite('#ffffff'))).toBe(true);
    expect(await hasWhiteBackground(await onWhite('#cc3333'))).toBe(false);
  });

  it('counts transparency as white', async () => {
    const transparent = await sharp({
      create: { width: 50, height: 50, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
    })
      .png()
      .toBuffer();
    expect(await hasWhiteBackground(transparent)).toBe(true);
  });
});

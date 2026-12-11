import type { Rendition } from '@hyllahq/api-types/assetDeliveryContract';
import sharp from 'sharp';
import { MAX_PIXELS } from './assetMetadata';

const CONTENT_TYPES = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' } as const;

export type RenderedImage = {
  bytes: Uint8Array;
  contentType: string;
  width: number;
  height: number;
};

const open = (source: Uint8Array) =>
  sharp(source, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).rotate();

/**
 * Makes one rendition of an image. A smaller image is not enlarged to fit the box, except to fill
 * it with `cover`. JPG has no transparency, so it is laid on white.
 */
export const renderRendition = async (
  source: Uint8Array,
  rendition: Pick<Rendition, 'format' | 'max_width' | 'max_height' | 'fit' | 'quality'>
): Promise<RenderedImage> => {
  let image = open(source);
  if (rendition.format === 'jpg') image = image.flatten({ background: '#ffffff' });
  image = image.resize(rendition.max_width, rendition.max_height, {
    fit: rendition.fit,
    withoutEnlargement: rendition.fit === 'inside'
  });
  const output =
    rendition.format === 'webp'
      ? image.webp({ quality: rendition.quality })
      : rendition.format === 'jpg'
        ? image.jpeg({ quality: rendition.quality, mozjpeg: true })
        : image.png({ compressionLevel: 9 });
  const { data, info } = await output.toBuffer({ resolveWithObject: true });
  return {
    bytes: new Uint8Array(data),
    contentType: CONTENT_TYPES[rendition.format],
    width: info.width,
    height: info.height
  };
};

/** Pixels this near white count as white. */
const WHITE_FROM = 240;
/** The share of the border that must be white, so a little noise or a shadow edge is allowed. */
const WHITE_SHARE = 0.98;
const SAMPLE_SIZE = 200;

/**
 * Whether the background of an image is white: the pixels along its edges, once transparency is
 * laid on white, are nearly all white.
 */
export const hasWhiteBackground = async (source: Uint8Array): Promise<boolean> => {
  const { data, info } = await open(source)
    .flatten({ background: '#ffffff' })
    .resize(SAMPLE_SIZE, SAMPLE_SIZE, { fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  let border = 0;
  let white = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x !== 0 && y !== 0 && x !== width - 1 && y !== height - 1) continue;
      border += 1;
      const at = (y * width + x) * channels;
      if (data.subarray(at, at + 3).every(value => value >= WHITE_FROM)) white += 1;
    }
  }
  return border > 0 && white / border >= WHITE_SHARE;
};

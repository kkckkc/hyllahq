import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import sharp from 'sharp';
import { dHash, HASH_HEIGHT, HASH_WIDTH } from './assetDuplicates';
import { AssetUploadError } from './assetIngest';

/** Thumbnails fit in a square of this size. */
export const THUMBNAIL_SIZE = 400;

// About 270 megapixels, sharp's default, refused rather than decoded
export const MAX_PIXELS = 268_402_689;

export type ImageInfo = {
  width: number;
  height: number;
  thumbnail: Uint8Array;
  /** A perceptual hash, to find the same image again. */
  phash: string;
};

/**
 * The dimensions of an image as it is shown (after EXIF rotation) and a WebP thumbnail of it.
 * The image is decoded from the stream as it arrives.
 */
export const readImage = async (content: ReadableStream<Uint8Array>): Promise<ImageInfo> => {
  const image = sharp({ limitInputPixels: MAX_PIXELS, failOn: 'error' });
  const input = Readable.fromWeb(content as NodeReadableStream<Uint8Array>);
  input.on('error', error => image.destroy(error));
  input.pipe(image);
  try {
    const [metadata, thumbnail, pixels] = await Promise.all([
      image.metadata(),
      image
        .clone()
        .rotate()
        .resize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, {
          fit: 'inside',
          withoutEnlargement: true
        })
        .webp({ quality: 80 })
        .toBuffer(),
      image
        .clone()
        .rotate()
        .greyscale()
        .resize(HASH_WIDTH, HASH_HEIGHT, { fit: 'fill' })
        .raw()
        .toBuffer()
    ]);
    const { width, height } = metadata.autoOrient ?? metadata;
    if (width === undefined || height === undefined) throw new Error('No dimensions');
    return {
      width,
      height,
      thumbnail: new Uint8Array(thumbnail),
      phash: dHash(new Uint8Array(pixels))
    };
  } catch {
    throw new AssetUploadError(400, 'The image could not be read; it may be damaged');
  }
};

/** Reads a stream piece by piece, without holding more of it than asked for. */
const createReader = (content: ReadableStream<Uint8Array>) => {
  const iterator = content[Symbol.asyncIterator]();
  let buffered: Uint8Array = new Uint8Array(0);
  let done = false;

  const fill = async (wanted: number) => {
    const chunks: Uint8Array[] = [buffered];
    let length = buffered.byteLength;
    while (length < wanted && !done) {
      const next = await iterator.next();
      if (next.done) {
        done = true;
        break;
      }
      chunks.push(next.value);
      length += next.value.byteLength;
    }
    if (chunks.length === 1) return;
    // Joined once, so a large box is not copied over and over
    buffered = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      buffered.set(chunk, offset);
      offset += chunk.byteLength;
    }
  };

  return {
    /** Exactly `count` bytes, or null at the end of the stream. */
    read: async (count: number): Promise<Uint8Array | null> => {
      await fill(count);
      if (buffered.byteLength < count) return null;
      const bytes = buffered.subarray(0, count);
      buffered = buffered.subarray(count);
      return bytes;
    },
    /** Passes over `count` bytes; false when the stream ends first. */
    skip: async (count: number): Promise<boolean> => {
      let left = count;
      while (left > 0) {
        if (buffered.byteLength === 0) {
          await fill(1);
          if (buffered.byteLength === 0) return false;
        }
        const taken = Math.min(left, buffered.byteLength);
        buffered = buffered.subarray(taken);
        left -= taken;
      }
      return true;
    },
    close: async () => {
      await iterator.return?.();
    }
  };
};

// A movie header bigger than this is not believed
const MAX_MOOV_BYTES = 64 * 1048576;

/** The duration given by the movie header (`mvhd`) of a `moov` box's content. */
const durationInMoov = (moov: Uint8Array): number | null => {
  const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  for (let offset = 0; offset + 8 <= moov.byteLength; ) {
    const size = view.getUint32(offset);
    const type = String.fromCharCode(...moov.subarray(offset + 4, offset + 8));
    if (size < 8 || offset + size > moov.byteLength) return null;
    if (type === 'mvhd') {
      const box = new DataView(moov.buffer, moov.byteOffset + offset + 8, size - 8);
      if (box.byteLength < 20) return null;
      const version = box.getUint8(0);
      if (box.byteLength < (version === 1 ? 32 : 20)) return null;
      const timescale = version === 1 ? box.getUint32(20) : box.getUint32(12);
      const duration = version === 1 ? Number(box.getBigUint64(24)) : box.getUint32(16);
      if (timescale === 0) return null;
      return Math.round((duration * 1000) / timescale);
    }
    offset += size;
  }
  return null;
};

/**
 * The duration in milliseconds of an MP4 video, from its movie header, or null when it cannot be
 * told. The media data before the header, if any, is read past rather than kept.
 */
export const readMp4Duration = async (
  content: ReadableStream<Uint8Array>
): Promise<number | null> => {
  const reader = createReader(content);
  try {
    for (;;) {
      const header = await reader.read(8);
      if (header === null) return null;
      const view = new DataView(header.buffer, header.byteOffset, 8);
      const type = String.fromCharCode(...header.subarray(4, 8));
      let size = view.getUint32(0);
      let headerSize = 8;
      if (size === 1) {
        const large = await reader.read(8);
        if (large === null) return null;
        size = Number(new DataView(large.buffer, large.byteOffset, 8).getBigUint64(0));
        headerSize = 16;
      }
      // A size of 0 means the box runs to the end of the file
      if (size === 0 && type !== 'moov') return null;
      if (size !== 0 && size < headerSize) return null;
      const contentSize = size === 0 ? MAX_MOOV_BYTES : size - headerSize;
      if (type === 'moov') {
        if (contentSize > MAX_MOOV_BYTES) return null;
        const moov = size === 0 ? null : await reader.read(contentSize);
        return moov === null ? null : durationInMoov(moov);
      }
      if (!(await reader.skip(contentSize))) return null;
    }
  } finally {
    await reader.close();
  }
};

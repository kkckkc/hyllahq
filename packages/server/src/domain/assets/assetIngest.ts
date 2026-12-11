import { createHash } from 'node:crypto';
import type { ASSET_CONTENT_TYPES } from '@hyllahq/api-types/assetsContract';

export type AssetContentType = keyof typeof ASSET_CONTENT_TYPES;

/** Why an upload was refused, with the HTTP status to answer with. */
export class AssetUploadError extends Error {
  constructor(
    readonly status: 400 | 413 | 415,
    message: string
  ) {
    super(message);
    this.name = 'AssetUploadError';
  }
}

export const tooLarge = (maxBytes: number) =>
  new AssetUploadError(413, `The file is larger than ${Math.floor(maxBytes / 1048576)} MB`);

// The major brands of ISO base media files that are MP4 video, rather than HEIC or AVIF images
const MP4_BRANDS = /^(iso[m2-9]|mp4[12]|avc1|dash|M4V |M4VH|M4VP|mmp4|MSNV|f4v )$/;

const ascii = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));

const startsWith = (bytes: Uint8Array, prefix: number[], offset = 0) =>
  prefix.every((byte, index) => bytes[offset + index] === byte);

/** How many leading bytes `sniffContentType` looks at. */
export const SNIFF_BYTES = 12;

/** The type of a file from its first bytes, or null when it is not one an asset may have. */
export const sniffContentType = (head: Uint8Array): AssetContentType | null => {
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (head.length >= 12 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (startsWith(head, [0x49, 0x49, 0x2a, 0x00]) || startsWith(head, [0x4d, 0x4d, 0x00, 0x2a])) {
    return 'image/tiff';
  }
  if (head.length >= 12 && ascii(head, 4, 8) === 'ftyp' && MP4_BRANDS.test(ascii(head, 8, 12))) {
    return 'video/mp4';
  }
  if (ascii(head, 0, 5) === '%PDF-') return 'application/pdf';
  return null;
};

export type IngestResult = {
  size: number;
  sha256: string;
  contentType: AssetContentType;
};

/**
 * Passes an upload through on its way to storage: it fails the stream once the upload is larger
 * than `maxBytes` or turns out not to be a type an asset may have, so nothing is kept, and it
 * notes the size, hash and type. `result()` is available once the stream has ended.
 */
export const createIngest = (maxBytes: number) => {
  const hash = createHash('sha256');
  let size = 0;
  let contentType: AssetContentType | null = null;
  // The first bytes are held back until there are enough to tell the type
  let head: Uint8Array | null = new Uint8Array(0);

  const sniff = (bytes: Uint8Array) => {
    const sniffed = sniffContentType(bytes);
    if (sniffed === null) {
      throw new AssetUploadError(
        415,
        'Unsupported file type: upload a JPG, PNG, WebP, TIFF, MP4 or PDF file'
      );
    }
    contentType = sniffed;
  };

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform: (chunk, controller) => {
      size += chunk.byteLength;
      if (size > maxBytes) throw tooLarge(maxBytes);
      hash.update(chunk);
      if (head === null) {
        controller.enqueue(chunk);
        return;
      }
      const joined = new Uint8Array(head.byteLength + chunk.byteLength);
      joined.set(head);
      joined.set(chunk, head.byteLength);
      if (joined.byteLength < SNIFF_BYTES) {
        head = joined;
        return;
      }
      sniff(joined);
      head = null;
      controller.enqueue(joined);
    },
    flush: controller => {
      if (head === null) return;
      if (head.byteLength === 0) throw new AssetUploadError(400, 'The file is empty');
      sniff(head);
      controller.enqueue(head);
      head = null;
    }
  });

  return {
    transform,
    result: (): IngestResult => {
      if (contentType === null) throw new Error('The upload has not been read to the end');
      return { size, sha256: hash.digest('hex'), contentType };
    }
  };
};

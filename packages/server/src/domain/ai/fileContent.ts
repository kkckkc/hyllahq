import type { DatabaseAdapter } from '../../db/database';
import type { ExternalConnectorEnv } from '../externalConnectors/externalConnector';
import sharp from 'sharp';
import { getDocumentProxy } from 'unpdf';
import { bytesOf, type FileStorage } from '../../storage/fileStorage';
import { MAX_PIXELS } from '../assets/assetMetadata';
import { openAssetFile } from '../assets/assetOriginal';
import { ASSET_SCOPE } from '../assets/assetService';
import type { ModelImage } from './aiModel';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_PDF_PAGES = 50;
export const MAX_TEXT_CHARS = 60_000;
export const MAX_IMAGE_SIDE = 2048;

/** What a model is given of a file: text, an image, or a PDF without a text layer. */
export type FileContent =
  | { kind: 'text'; text: string }
  | { kind: 'image'; image: ModelImage }
  | { kind: 'pdf'; data: string };

/** A file a model cannot be given. */
export class UnreadableFileError extends Error {
  constructor(
    readonly status: 'no_text' | 'unsupported' | 'too_large' | 'failed',
    message: string
  ) {
    super(message);
  }
}

/** The text of the first pages of a PDF; a scanned PDF without a text layer has none. */
const pdfContent = async (bytes: Uint8Array): Promise<FileContent> => {
  let text = '';
  let pageCount: number;
  try {
    // pdf.js takes over the buffer it is given
    const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    try {
      pageCount = pdf.numPages;
      const pages = Math.min(pageCount, MAX_PDF_PAGES);
      for (let number = 1; number <= pages && text.length < MAX_TEXT_CHARS; number++) {
        const content = await (await pdf.getPage(number)).getTextContent();
        for (const item of content.items) {
          if ('str' in item) text += item.hasEOL ? `${item.str}\n` : item.str;
        }
        text += '\n';
      }
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch {
    throw new UnreadableFileError('failed', 'The PDF could not be read; it may be damaged');
  }
  const trimmed = text.trim().slice(0, MAX_TEXT_CHARS);
  if (trimmed) return { kind: 'text', text: trimmed };
  if (pageCount > MAX_PDF_PAGES) {
    throw new UnreadableFileError(
      'too_large',
      `A scanned PDF can have at most ${MAX_PDF_PAGES} pages`
    );
  }
  return { kind: 'pdf', data: Buffer.from(bytes).toString('base64') };
};

/** The image as a JPEG a model takes: upright, on white and not larger than it needs. */
export const modelImage = async (bytes: Uint8Array): Promise<ModelImage> => {
  try {
    const data = await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize(MAX_IMAGE_SIDE, MAX_IMAGE_SIDE, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    return { mimeType: 'image/jpeg', data: data.toString('base64') };
  } catch {
    throw new UnreadableFileError('failed', 'The image could not be read; it may be damaged');
  }
};

/** Whether files of the type can be read for a model. */
export const isReadableType = (contentType: string) =>
  contentType === 'application/pdf' || contentType.startsWith('image/');

export const readFileContent = async (
  storage: FileStorage,
  workspaceId: string,
  file: { content_type: string; size: number } & Parameters<typeof openAssetFile>[2],
  /** Where the file is kept; language versions are apart from the assets themselves */
  scope: string = ASSET_SCOPE,
  /** Reaches the DAMs of bundles, for a file that is linked from one */
  dam?: { db: DatabaseAdapter; external?: ExternalConnectorEnv | undefined }
): Promise<FileContent> => {
  if (!isReadableType(file.content_type)) {
    throw new UnreadableFileError('unsupported', 'Only images and PDF documents can be read');
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new UnreadableFileError('too_large', 'The file is too large to read');
  }
  let bytes: Uint8Array;
  try {
    // A language version is always kept here; an asset itself may be in a DAM
    const stream =
      scope === ASSET_SCOPE
        ? await openAssetFile(storage, workspaceId, file, { ...dam, maxFileBytes: MAX_FILE_BYTES })
        : await storage.read(workspaceId, scope, file.file_key);
    let size = 0;
    bytes = await bytesOf(
      stream.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            size += chunk.byteLength;
            if (size > MAX_FILE_BYTES) {
              throw new UnreadableFileError('too_large', 'The file is too large to read');
            }
            controller.enqueue(chunk);
          }
        })
      )
    );
  } catch (error) {
    if (error instanceof UnreadableFileError) throw error;
    throw new UnreadableFileError('failed', 'The file could not be read from storage');
  }
  return file.content_type === 'application/pdf'
    ? pdfContent(bytes)
    : { kind: 'image', image: await modelImage(bytes) };
};

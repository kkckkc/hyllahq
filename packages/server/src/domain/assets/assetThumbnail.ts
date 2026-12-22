import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { THUMBNAIL_SIZE } from './assetMetadata';

const execute = promisify(execFile);
const RENDER_TIMEOUT_MS = 30_000;

export class ThumbnailUnavailable extends Error {}

/** Render from a local, seekable file, with bounded output and execution time. */
export const renderThumbnail = async (path: string, contentType: string, signal: AbortSignal) => {
  const video = contentType === 'video/mp4';
  const command = video ? 'ffmpeg' : 'pdftoppm';
  const args = video
    ? [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-enable_drefs',
        '0',
        '-threads',
        '1',
        '-i',
        path,
        '-map',
        '0:V:0',
        '-frames:v',
        '1',
        '-filter_threads',
        '1',
        '-vf',
        `scale=w='min(${THUMBNAIL_SIZE},iw)':h='min(${THUMBNAIL_SIZE},ih)':force_original_aspect_ratio=decrease`,
        '-an',
        '-threads',
        '1',
        '-f',
        'image2pipe',
        '-vcodec',
        'png',
        'pipe:1'
      ]
    : ['-f', '1', '-l', '1', '-singlefile', '-scale-to', String(THUMBNAIL_SIZE), '-png', path];
  try {
    const { stdout } = await execute(command, args, {
      encoding: 'buffer',
      timeout: RENDER_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      maxBuffer: 2 * 1024 * 1024,
      signal
    });
    signal.throwIfAborted();
    return new Uint8Array(
      await sharp(stdout, { limitInputPixels: THUMBNAIL_SIZE ** 2 })
        .resize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer()
    );
  } catch (error) {
    signal.throwIfAborted();
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new ThumbnailUnavailable(
      missing ? `${command} is unavailable` : `${command} could not render a preview`
    );
  }
};

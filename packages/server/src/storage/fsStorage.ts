import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, mkdir, open, rename, rm, unlink } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { assertSegment, FileNotFoundError, type FileStorage } from './fileStorage';

const isNotFound = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** Keeps files in a local directory as <baseDir>/<workspace>/<scope>/<name>. */
export const createFsStorage = (baseDir: string): FileStorage => {
  const root = resolve(baseDir);

  const pathOf = (...segments: string[]) => {
    segments.forEach(assertSegment);
    const path = resolve(root, join(...segments));
    if (!path.startsWith(root + sep)) {
      throw new Error('Invalid file storage path: it escapes the base directory');
    }
    return path;
  };

  return {
    read: async (workspaceId, scope, name) => {
      const path = pathOf(workspaceId, scope, name);
      // Opened up front, so a missing file is reported before the stream is handed out
      let handle: Awaited<ReturnType<typeof open>>;
      try {
        handle = await open(path, 'r');
      } catch (error) {
        if (isNotFound(error)) throw new FileNotFoundError(path);
        throw error;
      }
      return Readable.toWeb(handle.createReadStream()) as ReadableStream<Uint8Array>;
    },
    exists: async (workspaceId, scope, name) => {
      try {
        await access(pathOf(workspaceId, scope, name));
        return true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },
    write: async (workspaceId, scope, name, content) => {
      const path = pathOf(workspaceId, scope, name);
      // Written aside and renamed into place, so readers never see a partly written file
      const temporary = `${path}.tmp-${randomUUID()}`;
      await mkdir(dirname(path), { recursive: true });
      let size = 0;
      const counter = new Transform({
        transform: (chunk: Buffer, _, callback) => {
          size += chunk.byteLength;
          callback(null, chunk);
        }
      });
      try {
        await pipeline(
          Readable.fromWeb(content as NodeReadableStream<Uint8Array>),
          counter,
          createWriteStream(temporary)
        );
        await rename(temporary, path);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
      return { size };
    },
    delete: async (workspaceId, scope, name) => {
      try {
        await unlink(pathOf(workspaceId, scope, name));
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
    },
    deleteAll: async (workspaceId, scope) => {
      await rm(pathOf(workspaceId, scope), { recursive: true, force: true });
    }
  };
};

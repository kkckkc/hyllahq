import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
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
      try {
        return new Uint8Array(await readFile(path));
      } catch (error) {
        if (isNotFound(error)) throw new FileNotFoundError(path);
        throw error;
      }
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
      try {
        await writeFile(temporary, content);
        await rename(temporary, path);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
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

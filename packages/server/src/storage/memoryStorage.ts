import {
  assertSegment,
  bytesOf,
  FileNotFoundError,
  type FileStorage,
  streamOf
} from './fileStorage';

const keyOf = (...segments: string[]) => {
  segments.forEach(assertSegment);
  return segments.join('/');
};

/** Keeps files in memory, for tests; they are lost on restart and not shared between processes. */
export const createMemoryStorage = (): FileStorage => {
  const files = new Map<string, Uint8Array>();

  return {
    read: async (workspaceId, scope, name) => {
      const key = keyOf(workspaceId, scope, name);
      const content = files.get(key);
      if (content === undefined) throw new FileNotFoundError(key);
      return streamOf(content);
    },
    exists: async (workspaceId, scope, name) => files.has(keyOf(workspaceId, scope, name)),
    write: async (workspaceId, scope, name, content) => {
      const key = keyOf(workspaceId, scope, name);
      // Collected first, so a stream that fails leaves the old content
      const bytes = await bytesOf(content);
      files.set(key, bytes);
      return { size: bytes.byteLength };
    },
    delete: async (workspaceId, scope, name) => {
      files.delete(keyOf(workspaceId, scope, name));
    },
    deleteAll: async (workspaceId, scope) => {
      const prefix = `${keyOf(workspaceId, scope)}/`;
      for (const key of [...files.keys()]) {
        if (key.startsWith(prefix)) files.delete(key);
      }
    }
  };
};

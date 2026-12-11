import { assertSegment, FileNotFoundError, type FileStorage } from './fileStorage';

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
      return new Uint8Array(content);
    },
    exists: async (workspaceId, scope, name) => files.has(keyOf(workspaceId, scope, name)),
    write: async (workspaceId, scope, name, content) => {
      files.set(keyOf(workspaceId, scope, name), new Uint8Array(content));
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

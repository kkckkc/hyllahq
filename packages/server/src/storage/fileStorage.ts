/**
 * Stores file contents, such as uploaded assets, outside the database. A file is addressed by its
 * workspace, a scope within the workspace (such as 'assets') and a name within the scope.
 */
export type FileStorage = {
  /** Throws FileNotFoundError when the file does not exist. */
  read(workspaceId: string, scope: string, name: string): Promise<Uint8Array>;
  exists(workspaceId: string, scope: string, name: string): Promise<boolean>;
  /** Creates or replaces the file; readers see either the old or the new content. */
  write(workspaceId: string, scope: string, name: string, content: Uint8Array): Promise<void>;
  /** Does nothing when the file does not exist. */
  delete(workspaceId: string, scope: string, name: string): Promise<void>;
  /** Deletes every file in the scope. */
  deleteAll(workspaceId: string, scope: string): Promise<void>;
};

export class FileNotFoundError extends Error {
  constructor(readonly path: string) {
    super(`File not found: ${path}`);
    this.name = 'FileNotFoundError';
  }
}

/** Each part of an address must be a single, plain path segment. */
export const assertSegment = (segment: string) => {
  if (segment === '' || segment === '.' || segment === '..' || /[/\\\0]/.test(segment)) {
    throw new Error(`Invalid file storage path segment: '${segment}'`);
  }
};

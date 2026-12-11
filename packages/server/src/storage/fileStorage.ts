/**
 * Stores file contents, such as uploaded assets, outside the database. A file is addressed by its
 * workspace, a scope within the workspace (such as 'assets') and a name within the scope. Contents
 * are read and written as streams, so a large file never needs to sit whole in memory.
 */
export type FileStorage = {
  /** Throws FileNotFoundError, before any content is read, when the file does not exist. */
  read(workspaceId: string, scope: string, name: string): Promise<ReadableStream<Uint8Array>>;
  exists(workspaceId: string, scope: string, name: string): Promise<boolean>;
  /**
   * Creates or replaces the file with everything the stream yields; readers see either the old
   * or the new content. When the stream errors, the old content (or no file) stays, and the
   * stream's error is thrown.
   */
  write(
    workspaceId: string,
    scope: string,
    name: string,
    content: ReadableStream<Uint8Array>
  ): Promise<{ size: number }>;
  /** Does nothing when the file does not exist. */
  delete(workspaceId: string, scope: string, name: string): Promise<void>;
  /** Deletes every file in the scope. */
  deleteAll(workspaceId: string, scope: string): Promise<void>;
  /**
   * Only for storage that clients can fetch from directly: a short-lived URL that downloads the
   * file with the given headers, so the server need not stream it.
   */
  presignDownload?(
    workspaceId: string,
    scope: string,
    name: string,
    options: { contentDisposition: string; contentType: string }
  ): Promise<string>;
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

/** A stream of the bytes, for writing small contents. */
export const streamOf = (content: Uint8Array): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start: controller => {
      if (content.byteLength > 0) controller.enqueue(new Uint8Array(content));
      controller.close();
    }
  });

/** All the bytes of a stream, for small contents only. */
export const bytesOf = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    size += chunk.byteLength;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

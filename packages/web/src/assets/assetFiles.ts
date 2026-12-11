import type { Asset } from '@hyllahq/api-types/assetsContract';
import { fetchWithRefresh } from '../lib/apiClient';

const base = (workspace: string) => `/api/workspaces/${encodeURIComponent(workspace)}/assets`;

export const assetFileUrl = (workspace: string, id: string) =>
  `${base(workspace)}/${encodeURIComponent(id)}/file`;

export const assetThumbnailUrl = (workspace: string, id: string) =>
  `${base(workspace)}/${encodeURIComponent(id)}/thumbnail`;

/** The error of a failed upload, with the server's message. */
export class AssetUploadFailed extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'AssetUploadFailed';
  }
}

/**
 * Sends the file itself as the body, rather than a form, so that the server can stream it to
 * storage; the browser reads it from disk as it goes.
 */
const send = async (method: 'POST' | 'PUT', url: string, file: File): Promise<Asset> => {
  const response = await fetchWithRefresh(
    new Request(new URL(url, window.location.origin), {
      method,
      body: file,
      headers: {
        'content-type': file.type || 'application/octet-stream',
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`
      }
    })
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new AssetUploadFailed(
      response.status,
      body?.message ?? `Upload failed (${response.status})`
    );
  }
  return (await response.json()) as Asset;
};

export const uploadAsset = (workspace: string, file: File) => send('POST', base(workspace), file);

export const replaceAssetFile = (workspace: string, id: string, file: File) =>
  send('PUT', assetFileUrl(workspace, id), file);

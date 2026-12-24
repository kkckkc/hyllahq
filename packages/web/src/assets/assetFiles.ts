import { t } from '../i18n/i18n';
import type { Asset, LocaleFilePurpose } from '@hyllahq/api-types/assetsContract';
import { fetchWithRefresh } from '../lib/apiClient';

const base = (workspace: string) => `/api/workspaces/${encodeURIComponent(workspace)}/assets`;

export const assetFileUrl = (workspace: string, id: string) =>
  `${base(workspace)}/${encodeURIComponent(id)}/file`;

export const assetThumbnailUrl = (workspace: string, id: string) =>
  `${base(workspace)}/${encodeURIComponent(id)}/thumbnail`;

export const damPreviewUrl = (workspace: string, connector: string, externalId: string) =>
  `/api/workspaces/${encodeURIComponent(workspace)}/dams/${encodeURIComponent(connector)}/preview?id=${encodeURIComponent(externalId)}`;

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

/** The headers of an upload, whose body is the file itself. */
const fileHeaders = (file: File) => ({
  'content-type': file.type || 'application/octet-stream',
  'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`
});

/**
 * Sends the file itself as the body, rather than a form, so that the server can stream it to
 * storage; the browser reads it from disk as it goes.
 */
const send = async (method: 'POST' | 'PUT', url: string, file: File): Promise<Asset> => {
  const response = await fetchWithRefresh(
    new Request(new URL(url, window.location.origin), {
      method,
      body: file,
      headers: fileHeaders(file)
    })
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      message?: string;
    } | null;
    throw new AssetUploadFailed(
      response.status,
      body?.message ?? t('assets.uploadFailedStatus', { status: String(response.status) })
    );
  }
  return (await response.json()) as Asset;
};

export const uploadAsset = (workspace: string, file: File) => send('POST', base(workspace), file);

/** Uploads a file unless the library has it already, then answers with the asset that does. */
export const uploadOrReuseAsset = (workspace: string, file: File) =>
  send('POST', `${base(workspace)}?reuse=exact`, file) as Promise<Asset & { reused?: boolean }>;

export const replaceAssetFile = (workspace: string, id: string, file: File) =>
  send('PUT', assetFileUrl(workspace, id), file);

/** Gives one record a new asset in place of the one it has by a link; others keep the old one. */
export const replaceAssetOnRecord = (
  workspace: string,
  entityId: string,
  link: string,
  file: File
) =>
  send(
    'PUT',
    `/api/workspaces/${encodeURIComponent(workspace)}/entities/${encodeURIComponent(entityId)}/assets/${encodeURIComponent(link)}/file`,
    file
  ) as Promise<Asset & { link_id: string }>;

const localeFilePath = (workspace: string, id: string, purpose: string, locale: string) =>
  `${assetFileUrl(workspace, id).replace(/\/file$/, '')}/locale-files/${purpose}/${encodeURIComponent(locale)}`;

/** Where the caption or language version of an asset in a locale is downloaded. */
export const localeFileUrl = (
  workspace: string,
  id: string,
  purpose: LocaleFilePurpose,
  locale: string
) => localeFilePath(workspace, id, purpose, locale);

const failed = async (response: Response) => {
  const body = (await response.json().catch(() => null)) as {
    message?: string;
  } | null;
  return new AssetUploadFailed(
    response.status,
    body?.message ?? t('assets.failed', { status: response.status })
  );
};

/** Sets the caption of a video or the language version of a document in a locale. */
export const setLocaleFile = async (
  workspace: string,
  id: string,
  purpose: LocaleFilePurpose,
  locale: string,
  file: File
) => {
  const response = await fetchWithRefresh(
    new Request(new URL(localeFilePath(workspace, id, purpose, locale), window.location.origin), {
      method: 'PUT',
      body: file,
      headers: fileHeaders(file)
    })
  );
  if (!response.ok) throw await failed(response);
};

export const deleteLocaleFile = async (
  workspace: string,
  id: string,
  purpose: LocaleFilePurpose,
  locale: string
) => {
  const response = await fetchWithRefresh(
    new Request(new URL(localeFilePath(workspace, id, purpose, locale), window.location.origin), {
      method: 'DELETE'
    })
  );
  if (!response.ok) throw await failed(response);
};

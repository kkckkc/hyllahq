import { isIP } from 'node:net';
import type { AmazonSettings } from '@hyllahq/api-types/amazon';
import type { MerchantSettings } from '@hyllahq/api-types/googleMerchant';
import type { DeliveryConfig, DeliveryMethod } from '@hyllahq/api-types/deliveriesContract';
import { isPrivateAddress } from '../../utils/safeFetch';
import { type SendOptions, webhookUrlProblem } from '../webhooks/webhookSender';

/** What a target is configured with is not usable; the saver's mistake. */
export class DeliveryConfigError extends Error {}

type NetworkOptions = Pick<SendOptions, 'allowPrivateNetworks' | 'requireHttps'>;

// What `ssh-keygen -lf` prints: the unpadded base64 of the SHA-256 of the host key
const HOST_KEY_FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}=?$/;
const HOST_NAME = /^[A-Za-z0-9._:-]+$/;

export const SFTP_DEFAULT_PORT = 22;

export const NO_LOCAL_FOLDER_MESSAGE =
  'The installation has no folder for local deliveries: DEV_DELIVERY_DIR is not set';

/** Holds the folders of targets that name none, so no other target may be put in it. */
export const OWN_FOLDERS = 'targets';

/** A folder below the one of the installation; undefined for one of the target's own. */
const localPathOf = (path: string | undefined) => {
  if (path === undefined || path === '') return undefined;
  if (/^(\/|[A-Za-z]:)/.test(path) || path.includes('\\') || path.includes('\0')) {
    throw new DeliveryConfigError('The path must be a folder below the one of the installation');
  }
  const segments = path
    .split('/')
    .map(segment => segment.trim())
    .filter(segment => segment !== '' && segment !== '.');
  if (segments.includes('..')) {
    throw new DeliveryConfigError('The path must not contain ..');
  }
  if (segments[0]?.toLowerCase() === OWN_FOLDERS) {
    throw new DeliveryConfigError(
      `${OWN_FOLDERS} holds the folders of targets without a path; choose another`
    );
  }
  return segments.length === 0 ? undefined : segments.join('/');
};

/** The folder for the files of assets, which is below the one of the data file. */
export const assetsFolderFrom = (folder: string) => {
  const segments = folder
    .split('/')
    .map(segment => segment.trim())
    .filter(segment => segment !== '' && segment !== '.');
  if (
    segments.length === 0 ||
    segments.includes('..') ||
    /^(\/|[A-Za-z]:)/.test(folder) ||
    /[\\\0]/.test(folder)
  ) {
    throw new DeliveryConfigError('assets_folder must be a folder below the one of the data file');
  }
  return segments.join('/');
};

const needed = <T>(method: DeliveryMethod, field: string, value: T | undefined): T => {
  if (value === undefined || value === '') {
    throw new DeliveryConfigError(`${field} is required for the ${method} method`);
  }
  return value;
};

/**
 * Keeps the fields the method uses, checks that the ones it needs are there and fills in defaults.
 * Fields of other methods are dropped, so a changed method leaves nothing of the old one behind.
 */
export const normalizeConfig = (method: DeliveryMethod, config: DeliveryConfig): DeliveryConfig => {
  switch (method) {
    // Where it goes is in the Amazon or the Merchant settings
    case 'file':
    case 'amazon':
    case 'google_merchant':
      return {};
    case 'http':
      return { url: needed(method, 'url', config.url) };
    case 's3': {
      const prefix = config.prefix?.replace(/^\/+/, '') ?? '';
      return {
        bucket: needed(method, 'bucket', config.bucket),
        region: needed(method, 'region', config.region),
        access_key_id: needed(method, 'access_key_id', config.access_key_id),
        ...(prefix !== '' && { prefix: prefix.endsWith('/') ? prefix : `${prefix}/` }),
        ...(config.endpoint !== undefined && { endpoint: config.endpoint })
      };
    }
    case 'local': {
      const path = localPathOf(config.path);
      return path === undefined ? {} : { path };
    }
    case 'sftp': {
      const host = needed(method, 'host', config.host);
      if (!HOST_NAME.test(host)) throw new DeliveryConfigError('The host is not valid');
      const fingerprint = needed(method, 'host_key_sha256', config.host_key_sha256);
      if (!HOST_KEY_FINGERPRINT.test(fingerprint)) {
        throw new DeliveryConfigError(
          'host_key_sha256 must be a fingerprint as ssh-keygen -lf prints it: SHA256: and 43 characters'
        );
      }
      return {
        host,
        port: config.port ?? SFTP_DEFAULT_PORT,
        username: needed(method, 'username', config.username),
        host_key_sha256: fingerprint,
        ...(config.path !== undefined && config.path !== '' && { path: config.path })
      };
    }
  }
};

/**
 * Where the credentials of a target are sent. A stored credential is kept only while this stays
 * the same, so that changing a target cannot send what is stored to somewhere else.
 */
export const destinationOf = (
  method: DeliveryMethod,
  config: DeliveryConfig,
  amazon: AmazonSettings | null = null,
  merchant: MerchantSettings | null = null
) => {
  switch (method) {
    case 'google_merchant':
      return JSON.stringify([method, merchant?.merchant_id, merchant?.data_source]);
    case 'amazon':
      return JSON.stringify([method, amazon?.marketplace_id, amazon?.seller_id, amazon?.client_id]);
    case 'file':
    case 'local':
      return JSON.stringify([method]);
    case 'http':
      return JSON.stringify([method, config.url]);
    case 's3':
      return JSON.stringify([method, config.region, config.endpoint ?? null, config.access_key_id]);
    case 'sftp':
      return JSON.stringify([
        method,
        config.host,
        config.port,
        config.username,
        config.host_key_sha256
      ]);
  }
};

/** Whether a method sends credentials. The others stay inside the installation. */
export const needsSecret = (method: DeliveryMethod) => method !== 'file' && method !== 'local';

/**
 * Why the destination cannot be used, or null. Checks what can be told without looking names up;
 * senders refuse names that resolve to a private network when they connect.
 */
export const networkProblem = (
  method: DeliveryMethod,
  config: DeliveryConfig,
  options: NetworkOptions
): string | null => {
  switch (method) {
    // The hosts are Amazon's and Google's
    case 'file':
    case 'local':
    case 'amazon':
    case 'google_merchant':
      return null;
    case 'http':
      return webhookUrlProblem(config.url ?? '', options);
    case 's3':
      return config.endpoint === undefined ? null : webhookUrlProblem(config.endpoint, options);
    case 'sftp': {
      if (options.allowPrivateNetworks) return null;
      const host = (config.host ?? '').replace(/^\[|\]$/g, '').toLowerCase();
      const isPrivate =
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        (isIP(host) !== 0 && isPrivateAddress(host));
      return isPrivate ? 'The host points to a private network' : null;
    }
  }
};

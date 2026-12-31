import { BMECAT_FEED_ATTRIBUTES } from '@hyllahq/api-types/bmecatFeed';
import type {
  DeliveryConfig,
  DeliveryFormat,
  DeliveryMethod,
  FeedFormat
} from '@hyllahq/api-types/deliveriesContract';
import { GDSN_ATTRIBUTES } from '@hyllahq/api-types/gdsn';
import { GOOGLE_FEED_ATTRIBUTES } from '@hyllahq/api-types/googleFeed';
import { OPENAI_FEED_ATTRIBUTES } from '@hyllahq/api-types/openaiFeed';
import { t } from '../i18n/i18n';

export const METHOD_LABELS: Record<DeliveryMethod, () => string> = {
  file: () => t('channels.deliveryMethodFile'),
  http: () => t('channels.deliveryMethodHttp'),
  s3: () => t('channels.deliveryMethodS3'),
  sftp: () => t('channels.deliveryMethodSftp'),
  local: () => t('channels.deliveryMethodLocal'),
  amazon: () => t('channels.deliveryMethodAmazon'),
  google_merchant: () => t('channels.deliveryMethodMerchant')
};

export const METHOD_TEXTS: Record<DeliveryMethod, () => string> = {
  file: () => t('targets.methodFile'),
  http: () => t('targets.methodHttp'),
  s3: () => t('targets.methodS3'),
  sftp: () => t('targets.methodSftp'),
  local: () => t('targets.methodLocal'),
  amazon: () => t('targets.methodAmazon'),
  google_merchant: () => t('targets.methodMerchant')
};

export const FORMAT_NAMES: Record<DeliveryFormat, () => string> = {
  json: () => 'JSON',
  csv: () => 'CSV',
  google_xml: () => t('channels.deliveryFormatGoogle'),
  openai_jsonl: () => t('channels.deliveryFormatOpenAi'),
  bmecat_xml: () => t('channels.deliveryFormatBmecat'),
  gdsn_xml: () => t('channels.deliveryFormatGdsn'),
  amazon_listings: () => t('channels.deliveryFormatAmazon'),
  google_merchant: () => t('channels.deliveryFormatMerchant')
};

export const FEED_HINTS: Record<FeedFormat, () => string> = {
  google_xml: () => t('channels.deliveryFeedHint'),
  openai_jsonl: () => t('channels.deliveryOpenAiFeedHint'),
  bmecat_xml: () => t('channels.deliveryBmecatHint')
};

export const SECRET_LABELS: Record<Exclude<DeliveryMethod, 'file' | 'local'>, () => string> = {
  http: () => t('channels.signingSecret'),
  s3: () => t('channels.secretAccessKey'),
  sftp: () => t('channels.passwordOrPrivateKey'),
  amazon: () => t('channels.amazonClientSecret'),
  google_merchant: () => t('channels.merchantServiceAccountKey')
};

/** The names that a format has for its columns; null for one that takes any. */
export const columnNamesOf = (format: DeliveryFormat): readonly string[] | null => {
  switch (format) {
    case 'google_xml':
    case 'google_merchant':
      return GOOGLE_FEED_ATTRIBUTES;
    case 'openai_jsonl':
      return OPENAI_FEED_ATTRIBUTES;
    case 'bmecat_xml':
      return BMECAT_FEED_ATTRIBUTES;
    case 'gdsn_xml':
      return GDSN_ATTRIBUTES;
    default:
      return null;
  }
};

/** Where the method sends to, from what was entered for any method. */
export const configOf = (
  method: DeliveryMethod,
  config: Record<string, string>
): DeliveryConfig => {
  const text = (key: string) => config[key]?.trim() || undefined;
  if (method === 'http') return { url: text('url') };
  if (method === 's3') {
    return {
      bucket: text('bucket'),
      prefix: text('prefix'),
      region: text('region'),
      endpoint: text('endpoint'),
      access_key_id: text('access_key_id')
    };
  }
  if (method === 'sftp') {
    return {
      host: text('host'),
      port: text('port') ? Number(text('port')) : undefined,
      path: text('path'),
      username: text('username'),
      host_key_sha256: text('host_key_sha256')
    };
  }
  if (method === 'local') return { path: text('path') };
  return {};
};

/** Where a target of the method is, as one line; null when that says nothing more. */
export const addressOf = (method: DeliveryMethod, config: DeliveryConfig): string | null => {
  const { url, bucket, prefix, host, path } = config;
  switch (method) {
    case 'http':
      return url ?? null;
    case 's3':
      return [bucket, prefix].filter(Boolean).join('/') || null;
    case 'local':
      return path ?? null;
    case 'sftp':
      return [host, path].filter(Boolean).join(':') || null;
    default:
      return null;
  }
};

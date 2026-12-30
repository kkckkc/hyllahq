import type {
  DeliveryConfig,
  DeliveryFormat,
  DeliveryMethod,
  FeedFormat
} from '@hyllahq/api-types/deliveriesContract';
import { t } from '../i18n/i18n';

export const METHOD_LABELS: Record<DeliveryMethod, () => string> = {
  file: () => t('channels.deliveryMethodFile'),
  http: () => t('channels.deliveryMethodHttp'),
  s3: () => t('channels.deliveryMethodS3'),
  sftp: () => t('channels.deliveryMethodSftp'),
  amazon: () => t('channels.deliveryMethodAmazon'),
  google_merchant: () => t('channels.deliveryMethodMerchant')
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

export const SECRET_LABELS: Record<Exclude<DeliveryMethod, 'file'>, () => string> = {
  http: () => t('channels.signingSecret'),
  s3: () => t('channels.secretAccessKey'),
  sftp: () => t('channels.passwordOrPrivateKey'),
  amazon: () => t('channels.amazonClientSecret'),
  google_merchant: () => t('channels.merchantServiceAccountKey')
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
  return {};
};

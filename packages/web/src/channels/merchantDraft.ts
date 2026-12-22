import type { MerchantSettings } from '@hyllahq/api-types/googleMerchant';

/** The Merchant Center settings of a target as the form holds them. */
export type MerchantDraft = {
  merchantId: string;
  dataSource: string;
  contentLanguage: string;
  feedLabel: string;
};

export const merchantDraftOf = (settings: MerchantSettings | null): MerchantDraft => ({
  merchantId: settings?.merchant_id ?? '',
  dataSource: settings?.data_source ?? '',
  contentLanguage: settings?.content_language ?? '',
  feedLabel: settings?.feed_label ?? ''
});

export const merchantSettingsOf = (draft: MerchantDraft): MerchantSettings => ({
  merchant_id: draft.merchantId.trim(),
  data_source: draft.dataSource.trim(),
  content_language: draft.contentLanguage.trim().toLowerCase(),
  feed_label: draft.feedLabel.trim().toUpperCase()
});

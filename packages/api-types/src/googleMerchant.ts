import { z } from 'zod';

/** The job that asks Google how the products of a target stand. */
export const MERCHANT_STATUS_JOB_TYPE = 'delivery.merchant-status';

/**
 * Where a google_merchant target puts its products: the Merchant Center account, the data source
 * of the API that holds them, and which market they are for.
 */
export const merchantSettingsSchema = z.object({
  merchant_id: z
    .string()
    .trim()
    .regex(/^\d{1,20}$/, 'Use the number of the Merchant Center account')
    .describe('The Merchant Center account'),
  data_source: z
    .string()
    .trim()
    .regex(
      /^accounts\/\d{1,20}\/dataSources\/\d{1,20}$/,
      'Use the name of the data source, such as accounts/123/dataSources/456'
    )
    .describe('The primary data source of the type API that the products are put in'),
  content_language: z
    .string()
    .trim()
    .regex(/^[a-z]{2}$/, 'Use a two-letter language code, such as sv')
    .describe('The language of the products, as ISO 639-1'),
  feed_label: z
    .string()
    .trim()
    .regex(/^[A-Z0-9_-]{1,20}$/, 'Use a country code or a label of capitals, such as SE')
    .describe('The feed label of the products, usually the country they are sold in')
});
export type MerchantSettings = z.infer<typeof merchantSettingsSchema>;

/** The key of a Google service account, as Google gives it, which a google_merchant target stores. */
export const merchantSecretSchema = z.object({
  client_email: z.email(),
  private_key: z.string().min(1)
});

/**
 * sent waits for Google to process or review the product, accepted is approved somewhere and
 * disapproved nowhere, and issues is disapproved somewhere.
 */
export const MERCHANT_ITEM_STATUSES = ['sent', 'accepted', 'issues', 'deleted'] as const;
export type MerchantItemStatusCode = (typeof MERCHANT_ITEM_STATUSES)[number];

export const merchantItemIssueSchema = z.object({
  severity: z
    .enum(['DISAPPROVED', 'DEMOTED', 'NOT_IMPACTED', 'SEVERITY_UNSPECIFIED'])
    .describe('Only DISAPPROVED rejects the record; the others are warnings'),
  code: z.string(),
  attribute: z.string().nullable().describe('The attribute of the Google feed it is about'),
  message: z.string(),
  countries: z.array(z.string()).describe('Where it applies, as ISO 3166-1 codes')
});
export type MerchantItemIssue = z.infer<typeof merchantItemIssueSchema>;

export const merchantItemStatusSchema = z.object({
  target_id: z.string(),
  target_name: z.string(),
  channel: z.string(),
  entity_id: z.string(),
  offer_id: z.string(),
  status: z.enum(MERCHANT_ITEM_STATUSES),
  issues: z.array(merchantItemIssueSchema),
  sent_at: z.string(),
  checked_at: z.string().nullable()
});
export type MerchantItemStatus = z.infer<typeof merchantItemStatusSchema>;

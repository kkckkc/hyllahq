import { z } from 'zod';
import { columnSourceSchema } from './deliveryColumns';

/** The job that asks Amazon how the listings of a target stand. */
export const AMAZON_STATUS_JOB_TYPE = 'delivery.amazon-status';

export const AMAZON_REGIONS = ['na', 'eu', 'fe'] as const;
export type AmazonRegion = (typeof AMAZON_REGIONS)[number];

type Marketplace = {
  id: string;
  name: string;
  region: AmazonRegion;
  language_tag: string;
  currency: string;
  /** The locale to ask for product types in, where Amazon does not take the language tag. */
  schema_locale?: string;
};

const marketplace = (
  id: string,
  name: string,
  region: AmazonRegion,
  language_tag: string,
  currency: string
): Marketplace => ({ id, name, region, language_tag, currency });

export const AMAZON_MARKETPLACES: readonly Marketplace[] = [
  marketplace('ATVPDKIKX0DER', 'United States', 'na', 'en_US', 'USD'),
  marketplace('A2EUQ1WTGCTBG2', 'Canada', 'na', 'en_CA', 'CAD'),
  marketplace('A1AM78C64UM0Y8', 'Mexico', 'na', 'es_MX', 'MXN'),
  marketplace('A2Q3Y263D00KWC', 'Brazil', 'na', 'pt_BR', 'BRL'),
  marketplace('A1F83G8C2ARO7P', 'United Kingdom', 'eu', 'en_GB', 'GBP'),
  marketplace('A1PA6795UKMFR9', 'Germany', 'eu', 'de_DE', 'EUR'),
  marketplace('A13V1IB3VIYZZH', 'France', 'eu', 'fr_FR', 'EUR'),
  marketplace('APJ6JRA9NG5V4', 'Italy', 'eu', 'it_IT', 'EUR'),
  marketplace('A1RKKUPIHCS9HS', 'Spain', 'eu', 'es_ES', 'EUR'),
  marketplace('A1805IZSGTT6HS', 'Netherlands', 'eu', 'nl_NL', 'EUR'),
  { ...marketplace('AMEN7PMS3EDWL', 'Belgium', 'eu', 'fr_BE', 'EUR'), schema_locale: 'fr_FR' },
  marketplace('A2NODRKZP88ZB9', 'Sweden', 'eu', 'sv_SE', 'SEK'),
  marketplace('A1C3SOZRARQ6R3', 'Poland', 'eu', 'pl_PL', 'PLN'),
  marketplace('A1VC38T7YXB528', 'Japan', 'fe', 'ja_JP', 'JPY'),
  marketplace('A39IBJ37TRP1C6', 'Australia', 'fe', 'en_AU', 'AUD'),
  marketplace('A19VAU5U5O7RUS', 'Singapore', 'fe', 'en_SG', 'SGD')
];

export const findMarketplace = (id: string) => AMAZON_MARKETPLACES.find(item => item.id === id);

const fieldName = z.string().trim().min(1).max(100);
const productTypeName = z
  .string()
  .regex(/^[A-Z0-9_]{1,100}$/, 'Use the name of an Amazon product type, such as LUGGAGE');

const columnSchema = z.object({
  attribute: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]+(\.[a-z0-9_]+){0,4}$/, 'Use an Amazon attribute name, dots for nested ones')
    .describe('The Amazon attribute; dots reach into nested ones, such as item_dimensions.length'),
  source: columnSourceSchema
});
export type AmazonColumn = z.infer<typeof columnSchema>;

const productTypeSchema = z.object({
  product_type: productTypeName,
  browse_nodes: z
    .array(z.string().trim().min(1).max(30))
    .max(500)
    .default([])
    .describe('Browse node ids that take this product type; none makes it the default'),
  variation_theme: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .nullable()
    .default(null)
    .describe('How variants differ, such as COLOR; null lists them on their own'),
  columns: z
    .array(columnSchema)
    .max(200)
    .default([])
    .refine(
      columns => new Set(columns.map(column => column.attribute)).size === columns.length,
      'Use each attribute only once'
    )
});
export type AmazonProductTypeMapping = z.infer<typeof productTypeSchema>;

/** What an Amazon delivery target needs besides its credential. */
export const amazonSettingsSchema = z.object({
  marketplace_id: z
    .string()
    .refine(id => findMarketplace(id) !== undefined, 'Not a known marketplace'),
  seller_id: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{1,30}$/, 'Use the seller id, letters and digits'),
  client_id: z.string().trim().min(1).max(200).describe('The client id of the SP-API application'),
  sku_field: fieldName
    .nullable()
    .default(null)
    .describe('The export field holding the SKU; null uses the id of the record'),
  price_field: fieldName.nullable().default(null),
  stock_field: fieldName
    .nullable()
    .default(null)
    .describe('The export field holding the quantity in stock; null sends none, as for FBA'),
  product_types: z
    .array(productTypeSchema)
    .max(100)
    .default([])
    .refine(
      items => items.filter(item => item.browse_nodes.length === 0).length <= 1,
      'Only one product type can be the default'
    )
    .refine(
      items => new Set(items.map(item => item.product_type)).size === items.length,
      'Map each product type only once'
    )
});
export type AmazonSettings = z.infer<typeof amazonSettingsSchema>;

export const amazonProductTypeSummarySchema = z.object({
  name: z.string(),
  display_name: z.string()
});

export const amazonProductTypeSchema = z.object({
  product_type: z.string(),
  attributes: z.array(
    z.object({
      name: z.string(),
      title: z.string(),
      required: z.boolean(),
      paths: z.array(z.string()).describe('What a column can name to fill the attribute'),
      allowed_values: z.array(z.string()).nullable()
    })
  ),
  variation_themes: z.array(z.string())
});
export type AmazonProductType = z.infer<typeof amazonProductTypeSchema>;

export const AMAZON_ITEM_STATUSES = ['accepted', 'invalid', 'live', 'issues', 'deleted'] as const;
export type AmazonItemStatusCode = (typeof AMAZON_ITEM_STATUSES)[number];

export const amazonIssueSchema = z.object({
  severity: z.enum(['ERROR', 'WARNING', 'INFO']),
  code: z.string(),
  message: z.string(),
  attributes: z.array(z.string())
});
export type AmazonIssue = z.infer<typeof amazonIssueSchema>;

export const amazonItemStatusSchema = z.object({
  target_id: z.string(),
  target_name: z.string(),
  channel: z.string(),
  entity_id: z.string(),
  sku: z.string(),
  product_type: z.string(),
  asin: z.string().nullable(),
  status: z.enum(AMAZON_ITEM_STATUSES),
  issues: z.array(amazonIssueSchema),
  sent_at: z.string(),
  checked_at: z.string().nullable()
});
export type AmazonItemStatus = z.infer<typeof amazonItemStatusSchema>;

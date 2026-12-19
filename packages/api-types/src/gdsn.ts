import { z } from 'zod';
import { isValidGtin } from './validation';

/** A Global Location Number: 13 digits with the check digit of a GTIN-13. */
export const isValidGln = (value: string) => value.length === 13 && isValidGtin(value);

const gln = z
  .string()
  .trim()
  .refine(isValidGln, 'Not a valid GLN: 13 digits, the last one the check digit');

/** What a GDSN delivery target needs besides where its files go. */
export const gdsnSettingsSchema = z.object({
  information_provider_gln: gln.describe('The GLN of who provides the data'),
  information_provider_name: z.string().trim().min(1).max(200),
  data_pool_gln: gln.describe('The GLN of the data pool the messages go to'),
  target_market: z
    .string()
    .regex(/^\d{3}$/, 'Use the three digit ISO 3166 code of the country, such as 752')
    .describe('The target market, as a three digit ISO 3166 country code'),
  recipient_glns: z
    .array(gln)
    .max(100)
    .default([])
    .describe('Trading partners the items are published to; a publication is sent for each'),
  additional_locales: z
    .array(z.string().min(1).max(35))
    .max(20)
    .default([])
    .describe('Locales of the channel whose texts are sent besides that of the target'),
  hierarchy: z
    .object({
      relation_type: z.string().min(1).describe('Goes from a package to what it holds'),
      quantity_field: z.string().min(1).describe('The field of the relation holding the count')
    })
    .nullable()
    .default(null),
  response_path: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .default(null)
    .describe('The directory of the SFTP server that the data pool puts its responses in')
});
export type GdsnSettings = z.infer<typeof gdsnSettingsSchema>;

/** The texts of an item, which are sent in every locale of the target. */
export const GDSN_TEXT_ATTRIBUTES = [
  'functional_name',
  'description_short',
  'description'
] as const;

export const GDSN_MEASUREMENT_ATTRIBUTES = [
  'net_content',
  'gross_weight',
  'net_weight',
  'height',
  'width',
  'depth'
] as const;

export const GDSN_FLAG_ATTRIBUTES = [
  'is_base_unit',
  'is_consumer_unit',
  'is_despatch_unit',
  'is_invoice_unit',
  'is_orderable_unit'
] as const;

export const GDSN_UNIT_DESCRIPTORS = [
  'BASE_UNIT_OR_EACH',
  'PACK_OR_INNER_PACK',
  'CASE',
  'DISPLAY_SHIPPER',
  'MIXED_MODULE',
  'TRANSPORT_LOAD',
  'PALLET'
] as const;

/**
 * The fields of an item that a GDSN delivery writes. A value under another name is left out. The
 * GPC brick comes from the channel's classification, or from `gpc_brick`.
 */
export const GDSN_ATTRIBUTES: readonly string[] = [
  'gtin',
  'gpc_brick',
  'brand_name',
  'trade_item_unit_descriptor',
  'country_of_origin',
  'effective_date',
  ...GDSN_TEXT_ATTRIBUTES,
  ...GDSN_MEASUREMENT_ATTRIBUTES,
  ...GDSN_FLAG_ATTRIBUTES
];

export const isGdsnName = (name: string) => GDSN_ATTRIBUTES.includes(name);

/**
 * `sent` until the pool or a recipient answers; `received` and `review` are answers that decide
 * nothing yet.
 */
export const GDSN_STATUSES = [
  'sent',
  'received',
  'review',
  'accepted',
  'synchronised',
  'rejected'
] as const;
export const gdsnStatusSchema = z.enum(GDSN_STATUSES);
export type GdsnStatus = z.infer<typeof gdsnStatusSchema>;

export const GDSN_COMMANDS = ['ADD', 'CHANGE_BY_REFRESH'] as const;
export type GdsnCommand = (typeof GDSN_COMMANDS)[number];

export const gdsnMessageSchema = z.object({
  code: z.string().nullable(),
  text: z.string()
});
export type GdsnMessage = z.infer<typeof gdsnMessageSchema>;

/** How a record stands at a data pool, for one delivery target. */
export const gdsnItemStatusSchema = z.object({
  target_id: z.string(),
  target_name: z.string(),
  channel: z.string(),
  entity_id: z.string(),
  gtin: z.string(),
  status: gdsnStatusSchema,
  sent_at: z.string(),
  responses: z.array(
    z.object({
      recipient_gln: z.string().describe("'' for the answer of the data pool itself"),
      status: gdsnStatusSchema,
      messages: z.array(gdsnMessageSchema),
      received_at: z.string()
    })
  )
});
export type GdsnItemStatus = z.infer<typeof gdsnItemStatusSchema>;

export const gdsnResponseResultSchema = z.object({
  matched: z.number().int().describe('Answers about items this target has sent'),
  unmatched: z.number().int().describe('Answers that match no item of the target'),
  rejected: z.number().int().describe('Records the file rejected')
});
export type GdsnResponseResult = z.infer<typeof gdsnResponseResultSchema>;
